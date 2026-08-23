export async function deleteSelectedEmails(emailIds, {
  request,
  clearNotification = async () => {},
  concurrency = 4
}) {
  const ids = [...new Set(emailIds
    .map(Number)
    .filter(emailId => Number.isSafeInteger(emailId) && emailId > 0))];
  const deletedIds = [];
  const failures = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < ids.length) {
      const emailId = ids[nextIndex++];
      try {
        await request(`/extension/emails/${emailId}`, { method: 'DELETE' });
        deletedIds.push(emailId);
        await Promise.resolve(clearNotification(emailId)).catch(() => {});
      } catch (error) {
        failures.push({ emailId, error });
      }
    }
  }

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), ids.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { deletedIds, failures };
}
