import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Card, CheckRun, CheckScope, ClaudeRun, Law, Norm } from '../lib/types';

const HOUR = 3_600_000;
const RUN_LIMIT = 36 * HOUR;
const UNCHECKED_LIMIT = 3 * 24 * HOUR;
const SEVEN_DAY_NOTE = 'Quelle seit 7 Tagen nicht prüfbar';
const ALARM = { color: '#b00020', fontWeight: 700 };

const SCOPES: { scope: CheckScope; label: string; alarm: string }[] = [
  { scope: 'nacht', label: 'Letzter Abgleich (nachts)', alarm: 'Abgleich seit über 36 Stunden nicht gelaufen' },
  { scope: 'bund', label: 'Letzte Bundesprüfung', alarm: 'Bundesprüfung seit über 36 Stunden nicht gelaufen' },
];

type NormRow = Pick<Norm, 'id' | 'ref' | 'law_id' | 'source' | 'check_status' | 'unchecked_since' | 'stale'>;
type NotedCard = Pick<Card, 'id' | 'law_id' | 'front' | 'auto_fix_note'>;
type LawRow = Pick<Law, 'id' | 'short_name' | 'auto_fix_note'>;

interface Data {
  runs: (CheckRun | null)[];
  claude: ClaudeRun | null;
  unchecked: NormRow[];
  stale: NormRow[];
  cards: NotedCard[];
  laws: LawRow[];
}

/** Nur abgeschlossene Läufe zählen: ein abgebrochener Lauf darf den Alarm nicht verdecken. */
const latestRun = (scope: CheckScope) =>
  supabase
    .from('check_runs')
    .select('scope, finished_at, ok, changed, unchecked, failed, error')
    .eq('scope', scope)
    .not('finished_at', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1);

const NORM_COLUMNS = 'id, ref, law_id, source, check_status, unchecked_since, stale';

async function fetchData(now: Date): Promise<Data> {
  const before = new Date(now.getTime() - UNCHECKED_LIMIT).toISOString();
  const [night, federal, claude, old, stale, cards, laws] = await Promise.all([
    latestRun('nacht'),
    latestRun('bund'),
    supabase
      .from('claude_runs')
      .select('ran_at, cards_fixed, cards_released, reports_unfounded, cards_noted, laws_built')
      .order('ran_at', { ascending: false })
      .limit(1),
    supabase.from('norms').select(NORM_COLUMNS).lt('unchecked_since', before),
    supabase.from('norms').select(NORM_COLUMNS).eq('stale', true),
    supabase.from('cards').select('id, law_id, front, auto_fix_note').not('auto_fix_note', 'is', null),
    supabase.from('laws').select('id, short_name, auto_fix_note'),
  ]);
  const failed = [night, federal, claude, old, stale, cards, laws].find((r) => r.error);
  if (failed) throw failed.error;
  const staleRows = (stale.data ?? []) as NormRow[];
  const unchecked = new Map([...((old.data ?? []) as NormRow[]), ...staleRows].map((n) => [n.id, n]));
  return {
    runs: [night, federal].map((r) => (r.data?.[0] ?? null) as CheckRun | null),
    claude: (claude.data?.[0] ?? null) as ClaudeRun | null,
    unchecked: [...unchecked.values()],
    stale: staleRows,
    cards: (cards.data ?? []) as NotedCard[],
    laws: (laws.data ?? []) as LawRow[],
  };
}

/**
 * Das Sicherheitsnetz des Nachtlaufs setzt stale, ohne check_status zu ändern. Solche Normen hat der
 * letzte Lauf ihres Bereichs als ok gezählt: sie zählen hier als ungeprüft.
 */
function counters(run: CheckRun, stale: NormRow[]) {
  const inScope = stale.filter(
    (n) => n.check_status === 'ok' && n.source.startsWith('gii:') === (run.scope === 'bund'),
  );
  const shift = Math.min(inScope.length, run.ok ?? 0);
  return `ok ${(run.ok ?? 0) - shift} · geändert ${run.changed ?? 0} · ungeprüft ${(run.unchecked ?? 0) + shift}`;
}

const count = (n: number | null, one: string, many: string) => `${n ?? 0} ${n === 1 ? one : many}`;

function claudeSummary(c: ClaudeRun) {
  const parts = [
    count(c.cards_fixed, 'Karte korrigiert', 'Karten korrigiert'),
    count(c.reports_unfounded, 'Meldung unbegründet', 'Meldungen unbegründet'),
    count(c.cards_noted, 'Karte braucht dich', 'Karten brauchen dich'),
  ];
  if (c.cards_released) parts.push(count(c.cards_released, 'Karte freigeschaltet', 'Karten freigeschaltet'));
  if (c.laws_built) parts.push(count(c.laws_built, 'Gesetz erstellt', 'Gesetze erstellt'));
  return parts.join(' · ');
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

export default function LastCheck({ now }: { now?: Date }) {
  const [at] = useState(() => now ?? new Date());
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    fetchData(at).then(
      (d) => active && setData(d),
      () => active && setLoadError(true),
    );
    return () => {
      active = false;
    };
  }, [at]);

  const overdue = (iso: string | null | undefined) =>
    !iso || at.getTime() - new Date(iso).getTime() > RUN_LIMIT;

  let body;
  if (loadError) body = <p role="alert">Letzte Prüfung konnte nicht geladen werden.</p>;
  else if (!data) body = <p>Laden …</p>;
  else {
    const lawName = new Map(data.laws.map((l) => [l.id, l.short_name]));
    // Karten der 7-Tage-Regel kommen massenhaft: eine Zeile je Gesetz.
    const overdueByLaw = new Map<string, number>();
    for (const c of data.cards) {
      if (c.auto_fix_note === SEVEN_DAY_NOTE) overdueByLaw.set(c.law_id, (overdueByLaw.get(c.law_id) ?? 0) + 1);
    }
    const notedLaws = data.laws.filter((l) => l.auto_fix_note);
    body = (
      <>
        {SCOPES.map(({ scope, label, alarm }, i) => {
          const run = data.runs[i];
          return (
            <div key={scope}>
              <p>{`${label}: ${run?.finished_at ? dateTime(run.finished_at) : 'noch nie'}`}</p>
              {run && <p>{counters(run, data.stale)}</p>}
              {run?.failed && <p role="alert" style={ALARM}>{run.error ?? 'Lauf fehlgeschlagen'}</p>}
              {overdue(run?.finished_at) && <p role="alert" style={ALARM}>{alarm}</p>}
            </div>
          );
        })}

        <p>{`Letzte Claude-Sitzung: ${data.claude ? dateTime(data.claude.ran_at) : 'noch nie'}`}</p>
        {data.claude && <p>{claudeSummary(data.claude)}</p>}
        {overdue(data.claude?.ran_at) && (
          <p role="alert" style={ALARM}>Claude-Sitzung seit über 36 Stunden nicht gelaufen</p>
        )}

        {data.unchecked.length > 0 && (
          <div>
            <h3>Seit über 3 Tagen ungeprüft</h3>
            <ul>
              {data.unchecked.map((n) => (
                <li key={n.id}>{`${n.ref} (${lawName.get(n.law_id) ?? 'unbekanntes Gesetz'})`}</li>
              ))}
            </ul>
          </div>
        )}

        {data.cards.length > 0 && (
          <div>
            <h3>Karten mit Vermerk</h3>
            <ul>
              {[...overdueByLaw].map(([lawId, n]) => (
                <li key={lawId}>
                  {`${lawName.get(lawId) ?? 'unbekanntes Gesetz'}: ${count(n, 'Karte', 'Karten')} ausgeblendet – ${SEVEN_DAY_NOTE}`}
                </li>
              ))}
              {data.cards.filter((c) => c.auto_fix_note !== SEVEN_DAY_NOTE).map((c) => (
                <li key={c.id}>
                  <Link to={`/admin/karte/${c.id}`}>{c.front}</Link>: {c.auto_fix_note}
                </li>
              ))}
            </ul>
          </div>
        )}

        {notedLaws.length > 0 && (
          <div>
            <h3>Gesetze mit Vermerk</h3>
            <ul>
              {notedLaws.map((l) => (
                <li key={l.id}>
                  <strong>{l.short_name}</strong>: {l.auto_fix_note}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  }

  return (
    <section>
      <h2>Letzte Prüfung</h2>
      {body}
    </section>
  );
}
