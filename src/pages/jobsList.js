// Jobs — the pure bits. Reading a cron expression, describing a run, and
// deciding what a job's state actually IS.
//
// Separate from the component because every one of these is a claim that can
// be wrong in a way a screenshot will not show you: "next run in 3 hours" when
// it is 3 days, "succeeded" over a job that failed and retried.

/** A job is not one flag but three, and the UI needs the combination. */
export function jobState(job) {
  if (!job) return 'unknown'
  // RUNNING WINS. A paused job that is mid-run is running — the pause takes
  // effect at the next pick, and saying "paused" over a live action invites
  // somebody to start a second one.
  if (job.running) return 'running'
  if (job.status === 'pause') return 'paused'
  if (!job.schedule) return 'manual'
  return 'scheduled'
}

/**
 * A JOB OF THE INSTALL ITSELF (@xeplr/jobs migrations/0012): listed to every
 * company, changed by no one — the server refuses to save, pause or delete it
 * for every caller. The screen says so rather than offering buttons that fail.
 */
export function isSystemJob(job) {
  return Boolean(job && job.system)
}

/** Why a system job cannot be changed, in the words the screen shows. */
export const SYSTEM_JOB_TEXT = 'This is a system job. It does the workflows\' due work for every company — ' +
  'Wait boxes that run out of time, reminders and escalations, and runs that stopped halfway — ' +
  'so it cannot be changed, paused or deleted. You can still run it now.'

/** A time zone the browser can read (an IANA name such as Asia/Kolkata); blank is fine — the server's. */
export function timezoneProblem(zone) {
  const z = (zone || '').trim()
  if (!z) return null
  try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return null } catch (e) {
    return `"${z}" is not a time zone. Use a name such as Asia/Kolkata or Europe/London, or leave it empty for the server's.`
  }
}

export const STATE_LABELS = {
  running: 'Running',
  paused: 'Paused',
  manual: 'Manual only',
  scheduled: 'Scheduled',
  unknown: 'Unknown'
}

/**
 * A cron expression, in English — for the five-field expressions people
 * actually write. Anything else comes back null and the caller shows the
 * expression itself, which is honest: a wrong plain-English reading of a cron
 * is worse than the cron, because you cannot tell it is wrong.
 */
export function describeCron(expr) {
  if (!expr || typeof expr !== 'string') return null
  const f = expr.trim().split(/\s+/)
  if (f.length !== 5) return null
  const [min, hour, dom, mon, dow] = f

  const every = (v) => v === '*'
  const num = (v) => (/^\d+$/.test(v) ? Number(v) : null)
  const at = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

  // */n in the minute field — the commonest schedule anybody writes.
  const stepMin = /^\*\/(\d+)$/.exec(min)
  if (stepMin && every(hour) && every(dom) && every(mon) && every(dow)) {
    const n = Number(stepMin[1])
    return n === 1 ? 'Every minute' : `Every ${n} minutes`
  }

  const stepHour = /^\*\/(\d+)$/.exec(hour)
  if (num(min) !== null && stepHour && every(dom) && every(mon) && every(dow)) {
    const n = Number(stepHour[1])
    return n === 1 ? `Every hour, at ${min} past` : `Every ${n} hours, at ${min} past`
  }

  if (every(min) && every(hour) && every(dom) && every(mon) && every(dow)) return 'Every minute'
  if (num(min) !== null && every(hour) && every(dom) && every(mon) && every(dow)) {
    return `Every hour, at ${min} past`
  }
  if (num(min) !== null && num(hour) !== null && every(dom) && every(mon) && every(dow)) {
    return `Every day at ${at(hour, min)}`
  }
  if (num(min) !== null && num(hour) !== null && every(dom) && every(mon) && num(dow) !== null) {
    return `Every ${DAYS[num(dow) % 7]} at ${at(hour, min)}`
  }
  if (num(min) !== null && num(hour) !== null && num(dom) !== null && every(mon) && every(dow)) {
    return `Monthly on day ${dom} at ${at(hour, min)}`
  }
  return null
}

/**
 * When the next run is due, as something a person reads.
 *
 * Deliberately says OVERDUE rather than "in -2 minutes". A due time in the
 * past means the scheduler has not picked it — paused, not running, or stuck
 * with `running` left true by a process that died — and that is worth seeing
 * rather than rendering as a negative number.
 */
export function nextRunLabel(value, now) {
  if (!value) return null
  const at = new Date(value).getTime()
  if (Number.isNaN(at)) return null
  const delta = at - (now || Date.now())
  if (delta <= 0) return 'due now'
  const mins = Math.round(delta / 60000)
  if (mins < 1) return 'in under a minute'
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `in ${hours} hour${hours === 1 ? '' : 's'}`
  const days = Math.round(hours / 24)
  return `in ${days} day${days === 1 ? '' : 's'}`
}

/** How long a run took. Sub-second matters here — most actions are quick. */
export function durationLabel(ms) {
  if (ms === null || ms === undefined) return null
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  const mins = Math.floor(ms / 60000)
  const secs = Math.round((ms % 60000) / 1000)
  return `${mins}m ${secs}s`
}

/**
 * The last run of each job, keyed by job id.
 *
 * The LATEST by start time, not the last in the array — occurrences arrive in
 * whatever order the list endpoint returns them, and "the last one we were
 * sent" is not a fact about when anything ran.
 */
export function latestByJob(occurrences) {
  const out = {}
  ;(occurrences || []).forEach((o) => {
    if (!o || !o.jobId) return
    const prev = out[o.jobId]
    if (!prev || new Date(o.startedAt).getTime() > new Date(prev.startedAt).getTime()) out[o.jobId] = o
  })
  return out
}

/** Search and sort. No paging — a workspace's job list is short by nature. */
export function prepareJobs(jobs, { query = '', sort = 'name' } = {}) {
  const q = query.trim().toLowerCase()
  let rows = (jobs || []).filter((j) => {
    if (!q) return true
    // The ACTION is searched too: "which jobs push to the database" is a real
    // question, and the action is the answer to it.
    return [j.name, j.description, j.actionName].filter(Boolean).join(' ').toLowerCase().includes(q)
  })

  rows = rows.slice().sort((a, b) => {
    if (sort === 'next') {
      // Jobs with no next run sort LAST rather than first — a manual job is
      // not "due before everything else", it is simply not due.
      const at = a.nextRunAt ? new Date(a.nextRunAt).getTime() : Infinity
      const bt = b.nextRunAt ? new Date(b.nextRunAt).getTime() : Infinity
      return at - bt
    }
    if (sort === 'action') return String(a.actionName || '').localeCompare(String(b.actionName || ''))
    return String(a.name || '').localeCompare(String(b.name || ''))
  })

  return rows
}

/**
 * A running occurrence's progress, in words — or null when there is nothing
 * honest to say yet.
 *
 * ROWS READ, NOT A PERCENTAGE, and that is not a shortcut. The uploader counts
 * what it has read, because the write queue drains behind the read and waiting
 * for confirmation would report zero for minutes; and there is no denominator
 * to divide by, because a query source has no row count without running it
 * twice. A progress bar here would have to invent the total, and an invented
 * total is worse than a number that is simply true.
 *
 * Null while progress is absent — the first throttled write has not landed
 * yet, or the action reports nothing at all. Callers show "Running" on its own
 * rather than waiting for a number that may never come.
 */
export function progressLabel(occurrence) {
  const p = occurrence && occurrence.progress
  if (!p || p.rowsRead == null) return null
  return `${formatCount(p.rowsRead)} rows`
}

/** 1200 → "1.2K", 3400000 → "3.4M". Thousands separators past nine digits stop
 *  being readable at a glance, and a glance is all this gets. */
export function formatCount(n) {
  if (n == null || isNaN(n)) return '—'
  if (n < 1000) return String(n)
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}K`
  return `${(n / 1000000).toFixed(n < 10000000 ? 1 : 0)}M`
}

/**
 * Whether a live run has gone QUIET — reporting, then stopping.
 *
 * `progress.at` is the moment of the last update. A job that reported 400K
 * rows nine minutes ago and nothing since is not the same as one that reported
 * it two seconds ago, and the numbers alone cannot tell them apart. This is
 * what lets a row say "no update for 9m" instead of showing a stale count as
 * though it were current.
 *
 * Five minutes (SILENT_MS): the work beats on every batch it moves, so a
 * run silent that long is not running, whatever its status says.
 */
export function progressStale(occurrence, now = Date.now(), toleranceMs = SILENT_MS) {
  const at = occurrence && occurrence.progress && occurrence.progress.at
  if (!at) return false
  return now - new Date(at).getTime() > toleranceMs
}

/**
 * How long a run may go without progress before it is treated as not
 * running: five minutes, the same rule the host applies to the action runs
 * it records (a job's progress IS its action's progress).
 */
export const SILENT_MS = 5 * 60 * 1000

/** "last seen 8 s ago" / "last seen 7 min ago" from progress.at, or null. */
export function lastSeenLabel(occurrence, now = Date.now()) {
  const at = occurrence && occurrence.progress && occurrence.progress.at
  if (!at) return null
  const secs = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000))
  if (secs < 60) return `last seen ${secs} s ago`
  if (secs < 3600) return `last seen ${Math.floor(secs / 60)} min ago`
  return `last seen ${Math.floor(secs / 3600)} h ago`
}


/**
 * After a save: the line that says a scheduled job will NOT run, or null.
 * New jobs are saved Paused on purpose (write it now, start it later — see
 * Jobs.jsx JobEditor), and a schedule set and saved looked like a job that
 * would run. Read from the job as the list has it now, so turning it on
 * anywhere makes the line go.
 */
export function pausedNotice(job) {
  if (!job || isSystemJob(job) || !job.schedule || job.status !== 'pause') return null
  return '"' + (job.name || 'This job') + '" is saved, paused: it will not run on its schedule until you turn it on.'
}
