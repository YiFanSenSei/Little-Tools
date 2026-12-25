[CmdletBinding()]
param(
  [ValidatePattern('^[a-z0-9-]{1,64}$')][string]$Tool='toolbox',
  [switch]$Install,[switch]$CheckOnly,[switch]$NoShortcut,[switch]$Browser,
  [switch]$SkipOptional
)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version='24.24.0'
$allowed=@{
  'x64'='97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
  'arm64'='a7b7c68490e4a8cde1921fe5a0cfb3001d53f9c839e416903e4f28e727b62f60'
}
$arch=if($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64'){'arm64'}else{'x64'}
$engine='node-v'+$version+'-win-'+$arch
$cache=Join-Path $root '.runtime'
$local=Join-Path $cache $engine
$localNode=Join-Path $local 'node.exe'
$registry=Get-Content -LiteralPath (Join-Path $root 'tools.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$entry=@($registry|Where-Object {$_.id -ceq $Tool -and $_.path -ceq ('tools/'+$Tool)})
if($entry.Count -ne 1){throw '工具清单中没有这个入口。请使用完整项目。'}
$dir=Join-Path $root $entry[0].path
function Test-LocalNodeVersion([string]$Path){
  if(!$Path -or !(Test-Path -LiteralPath $Path -PathType Leaf)){return $false}
  try{
    $v=& $Path -p "process.versions.node"
    return ([version]$v -ge [version]'22.21.0' -and (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $Path) 'npm.cmd')))
  }catch{return $false}
}
function Install-LocalNode {
  if(![Environment]::Is64BitOperatingSystem){throw '请使用 64 位 Windows。'}
  $file=$engine+'.zip'
  $source='https://nodejs.org/dist/v'+$version+'/'+$file
  if(!(Test-Path -LiteralPath $cache)){New-Item -ItemType Directory -Path $cache | Out-Null}
  $runtime=Get-Item -LiteralPath $cache -Force
  if($runtime.Attributes -band [IO.FileAttributes]::ReparsePoint){throw '临时目录不能是链接。'}
  $work=Join-Path $cache ('bootstrap-'+[Guid]::NewGuid().ToString('N'))
  New-Item -Path $work -ItemType Directory | Out-Null
  $archive=Join-Path $work $file
  Write-Host "正在获取项目专用 Node.js $version ($arch)，不修改系统 PATH。"
  [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
  $ProgressPreference='SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $archive -TimeoutSec 180
  if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $allowed[$arch]){throw 'Node.js 官方包校验不通过，已停止。'}
  Expand-Archive -LiteralPath $archive -DestinationPath $work
  $candidate=Join-Path $work $engine
  if(!(Test-LocalNodeVersion (Join-Path $candidate 'node.exe'))){throw '下载的运行环境不可用。'}
  if(Test-Path -LiteralPath $local){throw '项目运行时目录已有文件，未覆盖。请检查 .runtime。'}
  $unpacked=(Resolve-Path -LiteralPath $candidate).Path
  if(!($unpacked.StartsWith($work+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) -or
    !([IO.Path]::GetFullPath($local).StartsWith($cache+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase))){throw '目录无效。'}
  Move-Item -LiteralPath $unpacked -Destination $local
  Remove-Item -LiteralPath $archive -Force
  Remove-Item -LiteralPath $work
}
function Set-ToolboxShortcut {
  $desk=[Environment]::GetFolderPath('Desktop')
  if(!$desk){Write-Warning '未找到桌面路径，已保留仓库入口。';return}
  $target=Join-Path $root '工具箱.cmd'
  $file=Join-Path $desk 'Little Tools 工具箱.lnk'
  $shell=New-Object -ComObject WScript.Shell
  $shortcut=$shell.CreateShortcut($file)
  if((Test-Path -LiteralPath $file) -and $shortcut.TargetPath -ne $target){Write-Warning '桌面已有同名快捷方式，未覆盖。';return}
  $shortcut.TargetPath=$target
  $shortcut.WorkingDirectory=$root
  $shortcut.WindowStyle=7
  $shortcut.Description='Little Tools 本地工具箱'
  $shortcut.IconLocation=(Join-Path $env:SystemRoot 'System32\shell32.dll')+',21'
  $shortcut.Save()
}
$node=$null
$installed=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1)
if($installed -and (Test-LocalNodeVersion $installed.Source)){$node=$installed.Source}
elseif(Test-LocalNodeVersion $localNode){$node=$localNode}
$git=Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue
if($CheckOnly){
  [pscustomobject]@{Tool=$Tool;Ready=[bool]$node;Git=[bool]$git;Architecture=$arch;PortableVersion=$version;Target=(Test-Path -LiteralPath (Join-Path $dir $(if($Tool -eq 'desktop-assistant'){'scripts\start.ps1'}else{'server.mjs'})))}
  return
}
if(!$node){Install-LocalNode;$node=$localNode}
$env:Path=(Split-Path -Parent $node)+';'+$env:Path
$env:LT_NODE_EXE=$node
if($Install){
  Write-Host '基础环境已就绪。'
  if(!$git){
    Write-Host 'Git 未安装，仅影响桌面助手组装与源码更新。安装可选，其他工具可直接使用。'
    if(!$SkipOptional -and (Get-Command winget.exe -ErrorAction SilentlyContinue)){
      $choice=Read-Host '通过 Windows 包管理器安装 Git？输入 Y 同意，直接回车跳过'
      if($choice -eq 'Y'){
        & winget.exe install --exact --id Git.Git --source winget
        if($LASTEXITCODE -ne 0){Write-Warning 'Git 安装未完成，之后可重试。'}
        else{$env:Path=[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')+';'+$env:Path}
      }
    }
  }
  if(!$SkipOptional){
    & $node (Join-Path $PSScriptRoot 'prepare.mjs')
    if($LASTEXITCODE -ne 0){Write-Warning '部分附加组件未安装，可以从工具箱内再次安装。'}
  }
  if(!$NoShortcut){Set-ToolboxShortcut}
}
if($Tool -eq 'desktop-assistant'){
  Push-Location -LiteralPath $dir
  try{& (Join-Path $dir 'scripts\start.ps1')}finally{Pop-Location}
  return
}
if($Tool -eq 'github-radar'){
  Push-Location -LiteralPath $dir
  try{& $node 'scripts/launch.mjs';if($LASTEXITCODE -ne 0){throw '拾星启动失败，请检查上方信息。'}}finally{Pop-Location}
  return
}
$script=Join-Path $dir 'server.mjs'
if(!(Test-Path -LiteralPath $script -PathType Leaf)){throw '没有找到服务入口。请完整解压项目。'}
if($entry[0].runtime -eq 'utility'){
  & $node (Join-Path $PSScriptRoot 'prepare.mjs') $Tool
  if($LASTEXITCODE -ne 0){throw '依赖未安装，请检查网络后重试。'}
}
$parameters=@('server.mjs','--open')
if($Browser){$parameters+='--browser'}
$process=Start-Process -WindowStyle Hidden -FilePath $node -ArgumentList $parameters -WorkingDirectory $dir -PassThru
if($process.WaitForExit(1200) -and $process.ExitCode -ne 0){throw '启动未成功，请检查工具端口是否被占用或在目录中运行 npm start。'}
Write-Host '已请求启动。关闭此命令窗口不会关闭工具。'
