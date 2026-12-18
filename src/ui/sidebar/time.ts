export function relativeTime(updatedAt?: number) {
  if (!updatedAt) return '';
  const date = new Date(updatedAt * 1000);
  const minutes = Math.max(0, (Date.now() - date.valueOf()) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return Math.floor(minutes) + ' 分';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时';
  if (minutes < 10080) return Math.floor(minutes / 1440) + ' 天';
  return date.getMonth() + 1 + '/' + date.getDate();
}
