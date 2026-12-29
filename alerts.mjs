// Rows exist only for opted-in forms. The submission table is the durable queue.
// A short lease prevents concurrent requests and the scheduled sweep racing to send.
const now = () => Math.floor(Date.now() / 1000)
const pending = `SELECT a.form_id, a.seen_seq, u.id AS owner, u.email,
    (SELECT max(s.seq) FROM cf_submissions s WHERE s.form_id=a.form_id) AS latest
  FROM cf_form_alerts a JOIN cf_forms f ON a.form_id=f.id
  JOIN auth_users u ON u.id=f.owner_id
  WHERE a.retry_at<=? AND EXISTS (
    SELECT 1 FROM cf_submissions s WHERE s.form_id=a.form_id AND s.seq>a.seen_seq
  )`

export async function sendAlerts(env, allowed, formId) {
  if (!env.EMAIL || !env.ORIGIN || !env.SENDER) return
  const db = env.DB
  const { results } = await db
    .prepare(pending + (formId ? ' AND a.form_id=?' : ' ORDER BY a.retry_at, a.form_id LIMIT 10'))
    .bind(now(), ...(formId ? [formId] : []))
    .all()
  for (const row of results) {
    const at = now()
    const lease = at + 300
    const claim = await db
      .prepare(
        `UPDATE cf_form_alerts SET retry_at=?
      WHERE form_id=? AND seen_seq=? AND retry_at<=?`,
      )
      .bind(lease, row.form_id, row.seen_seq, at)
      .run()
    if (claim.meta.changes !== 1) continue
    try {
      if (
        !(await allowed(db, 'alert-owner', row.owner, 25, 3600)) ||
        !(await allowed(db, 'alert-global', 'all', 100, 3600))
      )
        continue
      const url = new URL('/#responses/' + encodeURIComponent(row.form_id), env.ORIGIN)
      const result = await env.EMAIL.send({
        from: env.SENDER,
        to: row.email,
        subject: 'New form activity in Cleartify',
        text:
          'You have new responses to a Cleartify form. Sign in to review them.\n\n' +
          url.href +
          '\n\nTo stop these alerts, turn off email notifications in the form editor and save your changes.',
      })
      if (!result?.messageId) throw new Error('Notification not accepted')
      // Mark only submissions seen when this delivery began. Other submissions
      // remain pending and will be included in the next notification.
      await db
        .prepare(
          `UPDATE cf_form_alerts SET seen_seq=?, retry_at=?
        WHERE form_id=? AND seen_seq=? AND retry_at=?`,
        )
        .bind(row.latest, now() + 60, row.form_id, row.seen_seq, lease)
        .run()
    } catch {
      console.warn('Form notification pending retry')
    }
  }
}
