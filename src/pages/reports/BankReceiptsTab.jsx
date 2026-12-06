import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { formatDate, formatMoney, toISODate } from '../../lib/format'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { computeBankReceipts } from '../../lib/bankReceipts'
import ExportButtons from '../../components/ExportButtons'
import ReportPrintHeader from '../../components/ReportPrintHeader'

function firstOfMonth() {
  const d = new Date()
  return toISODate(new Date(d.getFullYear(), d.getMonth(), 1))
}

// How much customers have paid by bank for bills dated within a chosen date
// range -- e.g. everything transferred for bills dated 1-6 Dec. A bill counts
// if it was raised as a Bank sale, or if a Bank payment was recorded against
// it later (Sales -> Make Payment). Bank payments recorded without a bill
// (Customers -> Payments) can't be matched to an invoice date, so they're
// listed separately by the date they were received.
export default function BankReceiptsTab() {
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(toISODate())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const rangeValid = Boolean(from && to && from <= to)

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to])

  async function load() {
    if (!rangeValid) {
      setData(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const [invoices, bankPayments, unlinkedPayments] = await Promise.all([
        fetchAllRows(
          supabase
            .from('sale_invoices')
            .select('id, invoice_number, date, total, paid_amount, payment_type, customers(name)')
            .gte('date', from)
            .lte('date', to)
            .order('date', { ascending: true })
            .order('id', { ascending: true })
        ),
        // Joined on the bill's date rather than .in(<every bill id>), which
        // would overflow the request URL on a busy range.
        fetchAllRows(
          supabase
            .from('customer_payments')
            .select('id, invoice_id, date, amount, note, sale_invoices!inner(date)')
            .eq('payment_type', 'Bank')
            .not('invoice_id', 'is', null)
            .gte('sale_invoices.date', from)
            .lte('sale_invoices.date', to)
            .order('date', { ascending: true })
            .order('id', { ascending: true })
        ),
        fetchAllRows(
          supabase
            .from('customer_payments')
            .select('id, date, amount, note, customers(name)')
            .eq('payment_type', 'Bank')
            .is('invoice_id', null)
            .gte('date', from)
            .lte('date', to)
            .order('date', { ascending: true })
            .order('id', { ascending: true })
        ),
      ])
      setData({ invoices, bankPayments, unlinkedPayments })
    } catch (e) {
      setError(e.message || 'Failed to load bank receipts.')
      setData(null)
    }
    setLoading(false)
  }

  const result = useMemo(() => (data ? computeBankReceipts(data) : null), [data])

  const rangeText = rangeValid ? (from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`) : ''

  const exportRows = result
    ? [
        ...result.rows.map((r) => ({
          date: formatDate(r.date),
          invoice: r.invoiceNumber,
          customer: r.customer,
          invoiceTotal: r.invoiceTotal,
          atBilling: r.atBilling,
          later: r.later,
          total: r.total,
          remarks: r.remarks,
        })),
        { date: '', invoice: 'TOTAL', customer: '', invoiceTotal: null, atBilling: result.totals.atBilling, later: result.totals.later, total: result.totals.total, remarks: '' },
      ]
    : []
  const unlinkedExportRows = result
    ? [
        ...result.unlinked.map((p) => ({ date: formatDate(p.date), customer: p.customer, amount: p.amount, note: p.note })),
        { date: '', customer: 'TOTAL', amount: result.unlinkedTotal, note: '' },
      ]
    : []

  return (
    <div>
      <ReportPrintHeader title={`Bank Receipts${rangeText ? ` — bills dated ${rangeText}` : ''}`} />
      <div className="card no-print">
        <div className="form-grid">
          <label>
            Bills dated from
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            to
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.75rem', marginBottom: 0 }}>
          How much customers have paid by bank for bills dated in this range: bills raised as Bank sales, plus any
          Bank payment recorded against a bill (e.g. a credit bill settled by transfer through Sales → Make
          Payment), as of today. A Credit bill's own part-payment at billing isn't counted, as the system doesn't
          record how that was paid.
        </p>
      </div>

      {error && <div className="inline-error">{error}</div>}

      {!rangeValid ? (
        <p className="muted">{from && to ? 'The start date must not be after the end date.' : 'Select a start and end date.'}</p>
      ) : loading || !result ? (
        <p className="muted">{error ? '' : 'Loading…'}</p>
      ) : (
        <>
          <div className="toolbar">
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Paid by bank — bills dated {rangeText}</div>
              <div className="tile-value">{formatMoney(result.totals.total)}</div>
            </div>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Raised as Bank sales</div>
              <div className="tile-value">{formatMoney(result.totals.atBilling)}</div>
            </div>
            <div className="tile" style={{ margin: 0 }}>
              <div className="tile-label">Bank payments recorded on bills</div>
              <div className="tile-value">{formatMoney(result.totals.later)}</div>
            </div>
            <ExportButtons
              title={`Bank Receipts: bills dated ${rangeText}`}
              filename="bank_receipts"
              columns={[
                { key: 'date', label: 'Bill Date' },
                { key: 'invoice', label: 'Bill No' },
                { key: 'customer', label: 'Customer' },
                { key: 'invoiceTotal', label: 'Bill Total', money: true },
                { key: 'atBilling', label: 'Paid by Bank at Billing', money: true },
                { key: 'later', label: 'Bank Payments Recorded', money: true },
                { key: 'total', label: 'Total by Bank', money: true },
                { key: 'remarks', label: 'Remarks' },
              ]}
              rows={result.rows.length ? exportRows : []}
            />
          </div>

          <div className="card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Bill Date</th>
                  <th>Bill No</th>
                  <th>Customer</th>
                  <th style={{ textAlign: 'right' }}>Bill Total</th>
                  <th style={{ textAlign: 'right' }}>Paid by Bank at Billing</th>
                  <th style={{ textAlign: 'right' }}>Bank Payments Recorded</th>
                  <th style={{ textAlign: 'right' }}>Total by Bank</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.date)}</td>
                    <td>{r.invoiceNumber}</td>
                    <td>{r.customer}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(r.invoiceTotal)}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(r.atBilling)}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(r.later)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(r.total)}</td>
                    <td>{r.remarks}</td>
                  </tr>
                ))}
                {result.rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted">
                      No bank receipts for bills in this range.
                    </td>
                  </tr>
                )}
              </tbody>
              {result.rows.length > 0 && (
                <tfoot>
                  <tr style={{ fontWeight: 700 }}>
                    <td colSpan={4}>Total</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(result.totals.atBilling)}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(result.totals.later)}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(result.totals.total)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="card">
            <div className="toolbar" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>Bank payments received {rangeText} not tied to a bill</h3>
              <ExportButtons
                title={`Bank payments not tied to a bill: ${rangeText}`}
                filename="bank_payments_unlinked"
                columns={[
                  { key: 'date', label: 'Received' },
                  { key: 'customer', label: 'Customer' },
                  { key: 'amount', label: 'Amount', money: true },
                  { key: 'note', label: 'Note' },
                ]}
                rows={result.unlinked.length ? unlinkedExportRows : []}
              />
            </div>
            <p className="muted" style={{ fontSize: '0.8rem', marginTop: '-0.5rem' }}>
              Recorded under Customers → Payments without choosing a bill, so they can't be matched to a bill
              date — listed here by the date the money was received instead, and not included in the total above.
            </p>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Customer</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {result.unlinked.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDate(p.date)}</td>
                    <td>{p.customer}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(p.amount)}</td>
                    <td>{p.note}</td>
                  </tr>
                ))}
                {result.unlinked.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      None in this range.
                    </td>
                  </tr>
                )}
              </tbody>
              {result.unlinked.length > 0 && (
                <tfoot>
                  <tr style={{ fontWeight: 700 }}>
                    <td colSpan={2}>Total</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(result.unlinkedTotal)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </div>
  )
}
