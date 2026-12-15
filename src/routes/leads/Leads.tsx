import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { day, loadReport, matches, ReportError, statuses, time, totalFor, type Filter, type Report } from './report';
import './leads.css';

const paths = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  open: 'M5 12h14m-6-6 6 6-6 6',
  signOut: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  refresh: 'M21 5v6h-6M3 19v-6h6M20 10a8 8 0 0 0-14-3M4 14a8 8 0 0 0 14 3',
  all: 'M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h4',
  verified: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l3 3 5-6',
  review: 'M12 3 2 20h20L12 3ZM12 9v4m0 3v.1',
  pending: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM12 7v5l3 2',
  clear: 'M11 2c0 7-3 10-9 10 6 0 9 3 9 10 0-7 3-10 9-10-6 0-9-3-9-10Zm8 0v5m-2.5-2.5h5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
};
function Icon(props: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d={paths[props.name]} /></svg>;
}

const totals = [
  ['all', 'Inquiries'], ['verified', 'Verified'], ['review', 'Needs review'], ['pending', 'Pending'],
] as const;

function Briefing(props: { brief: Report['brief'] }) {
  return <>
    <p>{props.brief.headline}</p>
    <Show when={props.brief.actions?.length}>
      <ul><For each={props.brief.actions}>{action => <li>{action}</li>}</For></ul>
    </Show>
    <Show when={props.brief.ai}><p class="ll-ai"><strong>AI suggestion</strong> {props.brief.ai}</p></Show>
  </>;
}

export function Leads() {
  const [report, setReport] = createSignal<Report | null>(null);
  const [busy, setBusy] = createSignal('');
  const [error, setError] = createSignal('');
  const [confirmation, setConfirmation] = createSignal('');
  const [filter, setFilter] = createSignal<Filter>('all');
  const [search, setSearch] = createSignal('');
  const rows = createMemo(() => report()?.rows.filter(row => matches(row, filter(), search())) ?? []);

  let key = '';
  let current: AbortController | undefined;
  onSettled(() => {
    const previous = document.title;
    document.title = 'Lead monitor · Cleartify';
    return () => {
      document.title = previous;
      current?.abort();
      key = '';
    };
  });

  function signOut() {
    current?.abort();
    current = undefined;
    key = '';
    setReport(null);
    setError('');
    setConfirmation('');
    setBusy('');
    setSearch('');
    setFilter('all');
  }

  async function load(date: string, reference?: string, page = date === report()?.date ? report()?.page ?? 1 : 1) {
    if (current) return;
    const controller = new AbortController();
    current = controller;
    setBusy(reference ?? 'report');
    setError('');
    setConfirmation('');
    try {
      const result = await loadReport(key, date, AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]), reference, page);
      if (controller.signal.aborted) return;
      if (date !== report()?.date) {
        setFilter('all');
        setSearch('');
      }
      setReport(result);
      if (reference) {
        const row = result.rows.find(entry => entry.reference === reference);
        setConfirmation(`Rechecked ${reference.slice(0, 8)}. ${row ? statuses[row.status] + '.' : 'Report updated.'}`);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!report() || (err instanceof ReportError && err.status === 401)) signOut();
      setError(err instanceof ReportError ? err.message : 'Unable to reach Cleartify. Check your connection and try again.');
    } finally {
      if (current === controller) {
        current = undefined;
        setBusy('');
      }
    }
  }

  function enter(event: SubmitEvent) {
    event.preventDefault();
    const input = (event.currentTarget as HTMLFormElement).querySelector('input')!;
    key = input.value.trim();
    input.value = '';
    if (key) void load(day());
    else setError('Enter your workspace key.');
  }

  return <main class="ll">
    <header class="ll-bar">
      <div class="ll-wrap">
        <div class="ll-brand">
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="4">
            <path d="M22 5a12.5 12.5 0 1 0 6 15M12 14l5 5L28 7" />
          </svg>
          Cleartify
        </div>
        <Show when={report()}>{data => <>
          <span class="ll-org">{data().organization} <span> / </span> {data().workspace}</span>
          <Show when={data().demo}><span class="ll-demo">Demo</span></Show>
          <span class="ll-role">{data().role}</span>
          <button class="ll-signout" onClick={signOut}>Sign out <Icon name="signOut" /></button>
        </>}</Show>
      </div>
    </header>
    <Show when={report()} fallback={
      <div class="ll-entry">
        <form onSubmit={enter} autocomplete="off">
          <div class="ll-label"><Icon name="lock" /> Private workspace</div>
          <h1>Lead monitor</h1>
          <p>Check which form inquiries reached HubSpot and who received them.</p>
          <label for="ll-key">Workspace key</label>
          <input id="ll-key" type="password" required maxlength={128} autocomplete="off" spellcheck={false} disabled={!!busy()} />
          <Show when={error()}><p class="ll-error" role="alert">{error()}</p></Show>
          <button class="ll-button" disabled={!!busy()}>{busy() ? 'Opening…' : 'Open workspace'} <Icon name="open" /></button>
          <small>Cleartify forgets this key when you reload or sign out.</small>
        </form>
      </div>
    }>{data => <div class="ll-wrap ll-body">
      <div class="ll-head">
        <div><span class="ll-label">Daily overview</span><h1>Lead monitor</h1></div>
        <div class="ll-controls">
          <div class="ll-date">
            <button disabled={!!busy()} aria-label="Previous day" onClick={() => load(day(new Date(data().date), -1))}><Icon name="back" /></button>
            <input aria-label="Report date in UTC" type="date" value={data().date} max={day()} disabled={!!busy()} onChange={event => {
              const input = event.currentTarget;
              const requested = input.value;
              input.value = data().date;
              if (requested && requested <= day()) void load(requested);
            }} />
            <small>UTC</small>
            <button disabled={!!busy() || data().date >= day()} aria-label="Next day" onClick={() => load(day(new Date(data().date), 1))}><Icon name="next" /></button>
          </div>
          <button class="ll-button" disabled={!!busy()} onClick={() => load(data().date)}><Icon name="refresh" />{busy() === 'report' ? 'Loading…' : 'Refresh'}</button>
        </div>
      </div>
      <Show when={error()}><p class="ll-error" role="alert">{error()} The previous report is still displayed.</p></Show>
      <section aria-label="Filter inquiries by status" class="ll-kpis">
        <For each={totals}>{([value, label]) =>
          <button data-state={value} aria-pressed={filter() === value ? 'true' : 'false'} onClick={() => setFilter(value)}>
            <span><Icon name={value} />{label}</span>
            <strong>{totalFor(data().counts, value).toLocaleString()}</strong>
          </button>
        }</For>
      </section>
      <section class="ll-brief">
        <h2 class="ll-label"><Icon name="clear" /> Clear briefing</h2>
        <div>
          <Briefing brief={data().brief} />
          <Show when={data().archive}>{archive =>
            <details class="ll-archive">
              <summary><Icon name="next" />Last daily briefing · {archive().date} UTC</summary>
              <Briefing brief={archive().brief} />
            </details>
          }</Show>
        </div>
      </section>
      <section aria-labelledby="ll-title">
        <div class="ll-tools">
          <h2 id="ll-title">Inquiries <small aria-live="polite">{rows().length} shown</small></h2>
          <label class="ll-search">
            <Icon name="search" />
            <input type="search" aria-label="Search by site, form ID or reference" placeholder="Site, form or reference" value={search()} onInput={event => setSearch(event.currentTarget.value)} />
          </label>
          <select aria-label="Filter by status" value={filter()} onChange={event => setFilter(event.currentTarget.value as Filter)}>
            <option value="all">All statuses</option>
            <option value="review">Needs review</option>
            <For each={Object.entries(statuses)}>{([key, label]) => <option value={key}>{label}</option>}</For>
          </select>
        </div>
        <Show when={confirmation()}><p class="ll-note" role="status">{confirmation()}</p></Show>
        <Show when={data().truncated || data().page > 1}>
          <div class="ll-tools">
            <span>Page {data().page} · Filters apply to this page. Totals cover the full day.</span>
            <button class="ll-button" disabled={!!busy() || data().page <= 1} onClick={() => load(data().date, undefined, data().page - 1)}>Newer</button>
            <button class="ll-button" disabled={!!busy() || !data().truncated} onClick={() => load(data().date, undefined, data().page + 1)}>Older</button>
          </div>
        </Show>
        <div class="ll-list" aria-busy={busy() ? 'true' : 'false'}>
          <div class="ll-grid ll-label ll-columns" aria-hidden="true">
            <span>Time · UTC</span><span>Site / Form</span><span>Reference</span><span>Owner ID</span><span>Status</span>
          </div>
          <For each={rows()} keyed={row => row.reference} fallback={
            <p class="ll-empty">{data().counts.total ? 'No inquiries match these filters.' : 'No inquiries recorded for this date.'}</p>
          }>{row =>
            <details class="ll-row">
              <summary class="ll-grid">
                <time datetime={row().submitted_at}>{time(row().submitted_at)}</time>
                <span class="ll-site">{row().site} <small>#{row().form_id}</small></span>
                <code>{row().reference.slice(0, 8)}</code>
                <span class="ll-owner">{row().owner_id || '—'}</span>
                <span class="ll-badge" data-state={row().status}>{statuses[row().status]}</span>
                <Icon name="next" />
              </summary>
              <div class="ll-detail">
                <div>
                  <strong>{row().detail}</strong>
                  <p>Expected owner {row().expected_owner || '—'} · Observed owner {row().owner_id || '—'}</p>
                  <p>Checks {row().attempts} · Last check {row().checked_at || '—'}</p>
                  <code>{row().reference}</code>
                </div>
                <Show when={data().role === 'operator'}>
                  <button class="ll-button" disabled={!!busy()} onClick={() => load(data().date, row().reference)}>
                    <Icon name="refresh" />{busy() === row().reference ? 'Checking…' : 'Recheck'}
                  </button>
                </Show>
              </div>
            </details>
          }</For>
        </div>
      </section>
      <footer class="ll-footer">
        <span>Workspace apps · {data().apps.join(' / ')}</span>
        <span>Updated at {time(data().generated_at)} UTC</span>
      </footer>
    </div>}</Show>
  </main>;
}
