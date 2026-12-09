import { useState } from 'react'
import { addDays, formatDate, formatMoney } from '../../lib/format'
import { round2 } from '../../lib/gst'
import { explainMissing, matchStatement, parseStatement } from '../../lib/receipts'
import { fetchOpenBills, fetchReceipts } from '../../lib/receiptsData'
import ExportButtons from '../../components/ExportButtons'

// Receipts this far outside the statement's dates are loaded too, so a hint
// can point at a payment keyed in under the wrong date.
const HINT_DAYS = 14

const total = (list, pick = (x) => x.amount) => round2(list.reduce((sum, x) => sum + pick(x), 0))

// Paste the money-in lines from a bank statement and see which are recorded,
// which are missing, and which recorded Bank receipts the statement doesn't
// show. Nothing is saved or changed -- it only reads.
export default function BankStatementCheckTab() {
  const [text, setText] = useState('')
  const [tolerance, setTolerance] = useState(3)
  const [result, setResult] = useState(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')

  async function handleCheck() {
    setError('')
    setResult(null)
    const parsed = parseStatement(text)
    if (!parsed.lines.length) {
      setResult({ parsed })
      return
    }
    setChecking(true)
    try {
      const dates = parsed.lines.map((l) => l.date).sort()
      const margin = Math.max(HINT_DAYS, tolerance)
      const [entries, openBills] = await Promise.all([
        fetchReceipts(addDays(dates[0], -margin), addDays(dates[dates.length - 1], margin)),
        fetchOpenBills(),
      ])
      const match = matchStatement(parsed.lines, entries, { toleranceDays: tolerance })
      const notFound = match.notFound.map((line) => ({ ...line, hints: explainMissing(line, entries, openBills, match.usedKeys) }))
      setResult({ parsed, ...match, notFound, from: dates[0], to: dates[dates.length - 1] })
    } catch (e) {
      setError(e.message || 'Could not check the statement.')
    }
    setChecking(false)
  }

  const recordedLabel = (members) => members.map((m) => `${m.billNo || 'no bill'} (${formatMoney(m.amount)})`).join(', ')

  const matchedRows = (result?.matched ?? []).map((m) => ({
    key: m.line.id,
    date: formatDate(m.line.date),
    amount: m.line.amount,
    description: m.line.description,
    customer: m.members[0].customer,
    recorded: formatDate(m.members[0].date),
    detail: recordedLabel(m.members),
    check: [
      m.uncertain ? 'Another customer has the same amount - confirm the customer' : '',
      m.members.length > 1 ? `${m.members.length} entries added together` : '',
      m.gap !== 0 ? `Dates differ by ${Math.abs(m.gap)} day${Math.abs(m.gap) === 1 ? '' : 's'}` : '',
      m.members.some((x) => x.method !== 'Bank') ? 'Payment method not recorded' : '',
    ]
      .filter(Boolean)
      .join('; '),
  }))
  const missingRows = (result?.notFound ?? []).map((l) => ({
    key: l.id,
    date: formatDate(l.date),
    amount: l.amount,
    description: l.description,
    hints: l.hints.join(' | '),
  }))
  const extraRows = (result?.notOnStatement ?? []).map((e) => ({
    key: e.key,
    date: formatDate(e.date),
    customer: e.customer,
    amount: e.amount,
    source: e.sourceLabel,
    bill: e.billNo,
  }))

  return (
    <div>
      <div className="card">
        <h3>Check Against Bank Statement</h3>
        <p className="muted" style={{ fontSize: '0.85rem' }}>
          Paste the money-IN lines from your bank statement, one per line: a date (day/month/year) and the amount
          received, with the description if you like. Copying the Date, Description and Deposit columns straight
          from Excel works best. Do not include the Withdrawal or Balance columns — a withdrawal amount would be read
          as money received. Nothing is saved or changed.
        </p>
        <textarea
          rows={8}
          style={{ width: '100%', fontFamily: 'monospace' }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'01/12/2026\tPAYNOW AL AHAMED\t450.00\n02/12/2026\tFAST TRANSFER\t1,200.00'}
        />
        <div className="toolbar" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            Allow date difference
            <select value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))}>
              <option value={0}>Same day only</option>
              <option value={1}>1 day</option>
              <option value={3}>3 days</option>
              <option value={7}>7 days</option>
            </select>
          </label>
          <button type="button" className="btn" disabled={checking || !text.trim()} onClick={handleCheck}>
            {checking ? 'Checking…' : 'Check Statement'}
          </button>
        </div>
        {error && <div className="inline-error">{error}</div>}
      </div>

      {result?.parsed.problems.length > 0 && (
        <div className="card">
          <h3 className="inline-error" style={{ marginTop: 0 }}>
            {result.parsed.problems.length} line(s) could not be read — not checked
          </h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Line</th>
                <th>Text</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {result.parsed.problems.map((p) => (
                <tr key={p.lineNo}>
                  <td>{p.lineNo}</td>
                  <td>{p.raw}</td>
                  <td>{p.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result && !result.matched && !result.parsed.problems.length && <p className="muted">No money-in lines found in what was pasted.</p>}
      {result?.parsed.ignoredDebits > 0 && <p className="muted">{result.parsed.ignoredDebits} money-out line(s) ignored.</p>}

      {result?.matched && (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Statement lines checked</div>
              <div className="tile-value">
                {result.parsed.lines.length} · {formatMoney(total(result.parsed.lines))}
              </div>
            </div>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Recorded</div>
              <div className="tile-value">
                {result.matched.length} · {formatMoney(total(result.matched, (m) => m.line.amount))}
              </div>
            </div>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Missing from records</div>
              <div className="tile-value" style={{ color: result.notFound.length ? 'var(--danger)' : undefined }}>
                {result.notFound.length} · {formatMoney(total(result.notFound))}
              </div>
            </div>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Recorded, not on statement</div>
              <div className="tile-value">
                {result.notOnStatement.length} · {formatMoney(total(result.notOnStatement))}
              </div>
            </div>
          </div>

          <div className="card" style={{ overflowX: 'auto' }}>
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>Missing — on the statement but not recorded</h3>
              <ExportButtons
                title="Bank statement lines not recorded"
                filename="statement_missing"
                columns={[
                  { key: 'date', label: 'Date' },
                  { key: 'amount', label: 'Amount', money: true },
                  { key: 'description', label: 'Description' },
                  { key: 'hints', label: 'What to check' },
                ]}
                rows={missingRows}
              />
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Description</th>
                  <th>What to check</th>
                </tr>
              </thead>
              <tbody>
                {result.notFound.map((l) => (
                  <tr key={l.id}>
                    <td>{formatDate(l.date)}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(l.amount)}</td>
                    <td>{l.description}</td>
                    <td>
                      {l.hints.length ? l.hints.map((h) => <div key={h}>{h}</div>) : <span className="muted">No similar record or unpaid bill found</span>}
                    </td>
                  </tr>
                ))}
                {result.notFound.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      Every statement line has a matching record.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: '0.8rem', marginBottom: 0 }}>
              To record a missing payment for a specific bill, use Sales → Sale Invoices → Make Payment (this also
              clears that bill). Money that isn't from a customer (capital, refunds) will also appear here.
            </p>
          </div>

          <div className="card" style={{ overflowX: 'auto' }}>
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>
                Recorded as Bank but not on the statement ({formatDate(result.from)} – {formatDate(result.to)})
              </h3>
              <ExportButtons
                title="Recorded as Bank but not on statement"
                filename="records_not_on_statement"
                columns={[
                  { key: 'date', label: 'Date' },
                  { key: 'customer', label: 'Customer' },
                  { key: 'amount', label: 'Amount', money: true },
                  { key: 'source', label: 'Recorded As' },
                  { key: 'bill', label: 'Bill No' },
                ]}
                rows={extraRows}
              />
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Customer</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Recorded As</th>
                  <th>Bill No</th>
                </tr>
              </thead>
              <tbody>
                {result.notOnStatement.map((e) => (
                  <tr key={e.key}>
                    <td>{formatDate(e.date)}</td>
                    <td>{e.customer}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(e.amount)}</td>
                    <td>{e.sourceLabel}</td>
                    <td>{e.billNo || '—'}</td>
                  </tr>
                ))}
                {result.notOnStatement.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      Nothing — every Bank record in these dates is on the statement.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: '0.8rem', marginBottom: 0 }}>
              Check these: not actually received, wrong date or amount, really paid in cash, or simply left out of
              what you pasted.
            </p>
          </div>

          <div className="card" style={{ overflowX: 'auto' }}>
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>Recorded — matched</h3>
              <ExportButtons
                title="Bank statement lines matched"
                filename="statement_matched"
                columns={[
                  { key: 'date', label: 'Statement Date' },
                  { key: 'amount', label: 'Amount', money: true },
                  { key: 'description', label: 'Description' },
                  { key: 'customer', label: 'Customer' },
                  { key: 'recorded', label: 'Recorded Date' },
                  { key: 'detail', label: 'Bill (amount)' },
                  { key: 'check', label: 'Check' },
                ]}
                rows={matchedRows}
              />
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Statement Date</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Description</th>
                  <th>Customer</th>
                  <th>Recorded Date</th>
                  <th>Bill (amount)</th>
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {matchedRows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.date}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(r.amount)}</td>
                    <td>{r.description}</td>
                    <td>{r.customer}</td>
                    <td>{r.recorded}</td>
                    <td>{r.detail}</td>
                    <td>{r.check && <span className="tag tag-warning">{r.check}</span>}</td>
                  </tr>
                ))}
                {matchedRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      No matches.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
