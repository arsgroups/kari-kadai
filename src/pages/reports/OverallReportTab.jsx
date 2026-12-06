import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { formatMoney } from '../../lib/format'
import { fetchAllRows } from '../../lib/fetchAllRows'
import {
  OPENING_BALANCE_AMOUNT,
  OPENING_MONTH,
  OVERALL_COLUMNS,
  computeOverallMonths,
  exportOverallExcel,
  exportOverallPdf,
  formatOverallAmount,
  monthLabel,
  summarizeRows,
} from '../../lib/overallReport'
import ReportPrintHeader from '../../components/ReportPrintHeader'

function currentMonthKey() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const TOTAL_ROW_BACKGROUND = '#f4ede6'

// One row per month, one column per item, chained month to month from the
// confirmed S$10,000 opening balance (1 Aug 2026). Everything since that date
// is fetched once; any From/To selection is then worked out in memory, so
// changing months is instant. The chain always starts at the opening month
// even when From Month is later, so a later month's Opening Balance is
// whatever the months before it actually left behind.
export default function OverallReportTab() {
  const [fromMonth, setFromMonth] = useState(OPENING_MONTH)
  const [toMonth, setToMonth] = useState(currentMonthKey())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exportError, setExportError] = useState('')

  // Nothing before the opening anchor is tracked, so an earlier From Month is
  // treated as the opening month.
  const effFrom = fromMonth && fromMonth < OPENING_MONTH ? OPENING_MONTH : fromMonth
  const rangeValid = Boolean(effFrom && toMonth && effFrom <= toMonth)
  const rangeText = !rangeValid ? '' : effFrom === toMonth ? monthLabel(effFrom) : `${monthLabel(effFrom)} – ${monthLabel(toMonth)}`

  useEffect(() => {
    load()
  }, [])

  async function load() {
    setLoading(true)
    setError('')
    const since = `${OPENING_MONTH}-01`
    const byDate = (query) => query.gte('date', since).order('date', { ascending: true }).order('id', { ascending: true })
    try {
      const [invoices, payments, purchaseInvoices, supplierPayments, expenses, payouts] = await Promise.all([
        fetchAllRows(byDate(supabase.from('sale_invoices').select('id, date, total, balance, payment_type'))),
        fetchAllRows(byDate(supabase.from('customer_payments').select('id, date, invoice_id, amount'))),
        fetchAllRows(byDate(supabase.from('purchase_invoices').select('id, date, total').in('payment_type', ['Cash', 'Bank']))),
        fetchAllRows(byDate(supabase.from('supplier_payments').select('id, date, amount'))),
        fetchAllRows(byDate(supabase.from('expenses').select('id, date, scope, amount').eq('entry_type', 'expense'))),
        fetchAllRows(byDate(supabase.from('partner_payouts').select('id, date, amount'))),
      ])
      setData({ invoices, payments, purchaseInvoices, supplierPayments, expenses, payouts })
    } catch (e) {
      setError(e.message || 'Failed to load report data.')
    }
    setLoading(false)
  }

  const computed = useMemo(
    () => (data && rangeValid ? computeOverallMonths({ ...data, toMonth }) : null),
    [data, rangeValid, toMonth]
  )
  const rows = useMemo(() => (computed ? computed.rows.filter((r) => r.month >= effFrom) : []), [computed, effFrom])
  const totalRow = rows.length > 1 ? summarizeRows(rows) : null
  const finalBalance = rows.length ? rows[rows.length - 1].total : null
  const otherCollectedTotal = rows.reduce((sum, r) => sum + r.otherCollected, 0)
  const grossOutstandingTotal = rows.reduce((sum, r) => sum + r.outstandingGross, 0)
  const ledgerGap = computed && rows.length ? Math.round((computed.ledgerClosing - computed.rows[computed.rows.length - 1].total) * 100) / 100 : 0

  const fileStem = `overall-report-${effFrom}${effFrom === toMonth ? '' : `-to-${toMonth}`}`

  async function handleExport(kind) {
    setExportError('')
    try {
      const payload = { rows, totalRow, rangeText }
      if (kind === 'pdf') await exportOverallPdf(payload, `${fileStem}.pdf`)
      else await exportOverallExcel(payload, `${fileStem}.xlsx`)
    } catch (e) {
      setExportError(e.message || 'Export failed.')
    }
  }

  const displayRows = totalRow ? [...rows, totalRow] : rows

  return (
    <div>
      <ReportPrintHeader title={`Overall Report${rangeText ? ` — ${rangeText}` : ''}`} />
      <div className="card no-print">
        <div className="form-grid">
          <label>
            From Month
            <input type="month" min={OPENING_MONTH} value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
          </label>
          <label>
            To Month
            <input type="month" min={OPENING_MONTH} value={toMonth} onChange={(e) => setToMonth(e.target.value)} />
          </label>
        </div>
        <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.75rem', marginBottom: 0 }}>
          One row per selected month (a single month gives one consolidated row). Each row adds up as: Opening
          Balance + Actual Sales (every invoice raised, Cash + Bank + Credit) − Outstanding from Customers −
          Purchases &amp; Payments to Supplier − Daily Expenses − Monthly Expenses − Partner Payouts = Total
          Balance, which becomes the next month's Opening Balance. Outstanding from Customers is what is still
          unpaid today on that month's bills (pending and part-paid) — the same per-bill figure as Reports →
          Outstanding Payments — less any payments received that month that belong to no bill tracked here
          (bills before {monthLabel(OPENING_MONTH)}, or payments not linked to a bill). Because it is as of
          today, a month's Total Balance includes money collected later on that month's bills, so the latest
          month's balance is the current expected bank balance. Starts from {formatMoney(OPENING_BALANCE_AMOUNT)}{' '}
          as of {monthLabel(OPENING_MONTH)}; Capital is not included.
        </p>
      </div>

      {error && <div className="inline-error">{error}</div>}
      {exportError && <div className="inline-error no-print">Export failed: {exportError}</div>}

      {!rangeValid ? (
        <p className="muted">{fromMonth && toMonth ? 'From Month must not be after To Month.' : 'Select a From Month and To Month.'}</p>
      ) : loading || !computed ? (
        <p className="muted">{error ? '' : 'Loading…'}</p>
      ) : (
        <>
          <div className="toolbar no-print">
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Total Balance — end of {monthLabel(toMonth)}</div>
              <div className="tile-value">{formatOverallAmount(finalBalance, false)}</div>
            </div>
            <button type="button" className="btn-secondary" onClick={() => handleExport('pdf')}>
              Export PDF
            </button>
            <button type="button" className="btn-secondary" onClick={() => handleExport('excel')}>
              Export Excel
            </button>
            <button type="button" className="btn-secondary" onClick={() => window.print()}>
              Print
            </button>
          </div>

          <div className="card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Month</th>
                  {OVERALL_COLUMNS.map((c) => (
                    <th key={c.key} style={{ textAlign: 'right' }}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => {
                  const isTotal = row === totalRow
                  return (
                    <tr key={row.month} style={isTotal ? { background: TOTAL_ROW_BACKGROUND, fontWeight: 700 } : undefined}>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{isTotal ? row.month : monthLabel(row.month)}</td>
                      {OVERALL_COLUMNS.map((c) => (
                        <td
                          key={c.key}
                          style={{
                            textAlign: 'right',
                            whiteSpace: 'nowrap',
                            fontWeight: c.key === 'total' ? 700 : undefined,
                            color: c.outflow && row[c.key] > 0 ? 'var(--warning)' : undefined,
                          }}
                        >
                          {formatOverallAmount(row[c.key], c.outflow)}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {otherCollectedTotal >= 0.005 && (
            <p className="muted" style={{ fontSize: '0.8rem' }}>
              Outstanding from Customers above is net of {formatMoney(otherCollectedTotal)} received in{' '}
              {rangeText} for bills dated before {monthLabel(OPENING_MONTH)} or not linked to a bill. Before
              that deduction it is {formatMoney(grossOutstandingTotal)} — the figure Reports → Outstanding
              Payments shows for these months.
            </p>
          )}
          {Math.abs(ledgerGap) >= 0.01 && (
            <p className="muted" style={{ fontSize: '0.8rem' }}>
              The Bank Balance Ledger shows {formatOverallAmount(computed.ledgerClosing, false)} at the end of{' '}
              {monthLabel(toMonth)}, {formatMoney(Math.abs(ledgerGap))} {ledgerGap < 0 ? 'less' : 'more'} than the
              Total Balance above. Usual causes: bills paid after the end of {monthLabel(toMonth)} (counted here as
              already collected, since Outstanding is as of today), a bill part-paid at billing — e.g. cash taken
              on a credit invoice (counted here, not by the ledger) — or a customer paying more than a bill's
              balance (counted by the ledger, not here). Worth checking before sharing.
            </p>
          )}
        </>
      )}
    </div>
  )
}
