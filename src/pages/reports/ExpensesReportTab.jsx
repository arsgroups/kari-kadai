import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { formatDate, formatMoney, toISODate } from '../../lib/format'
import { round2 } from '../../lib/gst'
import { fetchAllRows } from '../../lib/fetchAllRows'
import ExportButtons from '../../components/ExportButtons'
import ReportPrintHeader from '../../components/ReportPrintHeader'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function currentMonthKey() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

// Last calendar day of a 'YYYY-MM' month -- day 0 of the next month.
function monthEnd(monthKey) {
  const [y, m] = monthKey.split('-').map(Number)
  return toISODate(new Date(y, m, 0))
}

// Lists every expense entry of one scope ('daily' or 'monthly') between a
// From Month and To Month (whole months, inclusive), with a total, and
// PDF/Excel/Print export. Top-ups are petty-cash movements, not spending,
// so only entry_type 'expense' rows are included -- same rule the Daily
// Closing report and P&L use. Monthly expenses are stored with the first of
// the month as their date, so they're labelled by month rather than day.
export default function ExpensesReportTab({ scope }) {
  const isDaily = scope === 'daily'
  const title = isDaily ? 'Daily Expenses Report' : 'Monthly Expenses Report'
  const [fromMonth, setFromMonth] = useState(currentMonthKey())
  const [toMonth, setToMonth] = useState(currentMonthKey())
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromMonth, toMonth, scope])

  async function load() {
    if (!fromMonth || !toMonth || fromMonth > toMonth) {
      setRows([])
      setError(fromMonth > toMonth ? 'From Month must not be after To Month.' : '')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await fetchAllRows(
        supabase
          .from('expenses')
          .select('date, description, amount, payment_method, remarks, expense_categories(name)')
          .eq('scope', scope)
          .eq('entry_type', 'expense')
          .gte('date', `${fromMonth}-01`)
          .lte('date', monthEnd(toMonth))
          .order('date', { ascending: true })
          .order('created_at', { ascending: true })
      )
      setRows(data)
    } catch (e) {
      setError(e.message || 'Failed to load expenses.')
      setRows([])
    }
    setLoading(false)
  }

  const total = useMemo(() => round2(rows.reduce((sum, r) => sum + Number(r.amount), 0)), [rows])

  const dateLabel = (r) => (isDaily ? formatDate(r.date) : monthLabel(r.date.slice(0, 7)))

  const exportRows = [
    ...rows.map((r) => ({
      date: dateLabel(r),
      category: r.expense_categories?.name ?? 'Uncategorized',
      description: r.description ?? '',
      payment_method: r.payment_method ?? '',
      remarks: r.remarks ?? '',
      amount: Number(r.amount),
    })),
    { date: '', category: 'Total', description: '', payment_method: '', remarks: '', amount: total },
  ]

  const rangeText = fromMonth === toMonth ? monthLabel(fromMonth) : `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`

  return (
    <div>
      <ReportPrintHeader title={`${title} — ${rangeText}`} />
      <div className="card no-print">
        <div className="form-grid">
          <label>
            From Month
            <input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
          </label>
          <label>
            To Month
            <input type="month" value={toMonth} onChange={(e) => setToMonth(e.target.value)} />
          </label>
        </div>
        <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.75rem', marginBottom: 0 }}>
          {isDaily
            ? 'Every daily expense entry from the first day of the From Month to the last day of the To Month. Petty-cash top-ups are not expenses and are left out.'
            : 'Every monthly expense entry (rent, salaries, bills, equipment and other monthly entries) for the selected months, listed by month.'}
        </p>
      </div>

      {error && <div className="inline-error">{error}</div>}

      <div className="toolbar">
        <div className="tile" style={{ margin: 0 }}>
          <div className="tile-label">Total — {rangeText}</div>
          <div className="tile-value">{formatMoney(total)}</div>
        </div>
        <ExportButtons
          title={`${title}: ${rangeText}`}
          filename={isDaily ? 'daily_expenses_report' : 'monthly_expenses_report'}
          columns={[
            { key: 'date', label: isDaily ? 'Date' : 'Month' },
            { key: 'category', label: 'Category' },
            { key: 'description', label: 'Description' },
            { key: 'payment_method', label: 'Payment' },
            { key: 'remarks', label: 'Remarks' },
            { key: 'amount', label: 'Amount', money: true },
          ]}
          rows={rows.length ? exportRows : []}
        />
      </div>

      <div className="card">
        {loading ? (
          <p className="muted">Loading…</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>{isDaily ? 'Date' : 'Month'}</th>
                <th>Category</th>
                <th>Description</th>
                <th>Payment</th>
                <th>Remarks</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{dateLabel(r)}</td>
                  <td>{r.expense_categories?.name ?? 'Uncategorized'}</td>
                  <td>{r.description || '—'}</td>
                  <td>{r.payment_method || '—'}</td>
                  <td>{r.remarks || '—'}</td>
                  <td>{formatMoney(r.amount)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No {isDaily ? 'daily' : 'monthly'} expenses in this range.
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr style={{ fontWeight: 700 }}>
                  <td colSpan={5}>Total</td>
                  <td>{formatMoney(total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>
    </div>
  )
}
