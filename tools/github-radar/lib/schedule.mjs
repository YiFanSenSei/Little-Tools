export const ZONE = 'Asia/Shanghai';
export const defaultSchedule = { weekday: 1, time: '09:00' };

export function scheduleOf(value = {}) {
  const weekday = value.weekday === undefined ? defaultSchedule.weekday : value.weekday;
  const time = value.time === undefined ? defaultSchedule.time : value.time;
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
      typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw Object.assign(new Error('请指定有效的每周日期和 24 小时时间。'), { status: 400 });
  }
  return { weekday, time };
}

// All schedule arithmetic uses UTC+8 regardless of the machine timezone.
export function nextWeekly(after = new Date(), value = {}) {
  const { weekday, time } = scheduleOf(value);
  const [hours, minutes] = time.split(':').map(Number);
  const local = new Date(after.getTime() + 8 * 3600_000);
  const offset = (weekday + 7 - local.getUTCDay()) % 7;
  const candidate = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(),
    local.getUTCDate() + offset, hours, minutes) - 8 * 3600_000);
  if (candidate <= after) candidate.setUTCDate(candidate.getUTCDate() + 7);
  return candidate.toISOString();
}

export function lastWeekly(now = new Date(), value = {}) {
  return new Date(new Date(nextWeekly(now, value)).getTime() - 7 * 86400_000).toISOString();
}

export function weeklyDue(settings, state, now = new Date()) {
  if (!settings.weeklyEnabled) return false;
  const last = lastWeekly(now, settings);
  return !(state?.lastSuccess >= last || settings.scheduleChangedAt >= last);
}
