import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { formatDate, formatMoney, toISODate } from '../../lib/format'
import { round2 } from '../../lib/gst'
import { METHOD_NOT_RECORDED, combineByCustomerDay, findPossibleDuplicates, matchesSearch } from '../../lib/receipts'
import { fetchReceipts } from '../../lib/receiptsData'
import { useAuth } from '../../contexts/AuthContext'
import ExportButtons from '../../components/ExportButtons'

function firstOfMonth() {
  const d = new Date()
  return toISODate(new Date(d.getFullYear(), d.getMonth(), 1))
}

// Every receipt from customers in a date range -- recorded payments and bills
// paid at billing -- filterable and searchable so any line on a bank
// statement can be looked up. refreshKey changes whenever a payment is added
// elsewhere on the screen.
export default function PaymentHistory({ refreshKey }) {
  const { isAdmin } = useAuth()
  const [from, setFrom] = useState(firstOfMonth())
  const [to, setTo] = useState(toISODate())
  const [customer, setCustomer] = useState('')
  const [method, setMethod] = useState('')
  const [search, setSearch] = useState('')
  const [includeSales, setIncludeSales] = useState(true)
  const [combine, setCombine] = useState(false)
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editTypeDraft, setEditTypeDraft] = useState('Cash')
  const [editDateDraft, setEditDateDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  const rangeValid = Boolean(from && to && from <= to)

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, refreshKey])

  async function load() {
    if (!rangeValid) {
      setEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      setEntries(await fetchReceipts(from, to))
    } catch (e) {
      setError(e.message || 'Failed to load payments.')
      setEntries([])
    }
    setLoading(false)
  }

  const customerNames = useMemo(() => [...new Set(entries.map((e) => e.customer))].sort((a, b) => a.localeCompare(b)), [entries])
  const duplicates = useMemo(() => findPossibleDuplicates(entries), [entries])

  const filtered = entries.filter(
    (e) =>
      (includeSales || e.source === 'payment') &&
      (!customer || e.customer === customer) &&
      (!method || e.method === method)
  )
  // In the combined view the search runs on the combined amount, which is
  // what a bank statement shows.
  const shown = combine ? combineByCustomerDay(filtered).filter((g) => matchesSearch({ ...g, billNo: g.bills.join(' '), note: '' }, search)) : filtered.filter((e) => matchesSearch(e, search))

  const total = (list) => round2(list.reduce((sum, e) => sum + e.amount, 0))
  const bankTotal = total(shown.filter((e) => e.method === 'Bank'))
  const cashTotal = total(shown.filter((e) => e.method === 'Cash'))

  // Corrects a Cash/Bank mix-up, or the date, on an already-recorded payment.
  // Feeds straight into anything that reads payment_type/date downstream
  // (Daily Report, ledgers), so fixing it here also fixes those.
  function startEdit(entry) {
    setEditingId(entry.id)
    setEditTypeDraft(entry.method)
    setEditDateDraft(entry.date)
    setError('')
  }

  async function handleSaveEdit(id) {
    setSavingEdit(true)
    setError('')
    const { error } = await supabase.from('customer_payments').update({ payment_type: editTypeDraft, date: editDateDraft }).eq('id', id)
    setSavingEdit(false)
    if (error) {
      setError(error.message)
      return
    }
    setEditingId(null)
    load()
  }

  // Deleting the row is enough to restore the credit: a bill's outstanding
  // amount is always computed from whatever payments still reference it.
  async function handleDelete(entry) {
    if (
      !window.confirm(
        `Delete this ${formatMoney(entry.amount)} payment from ${entry.customer} on ${formatDate(entry.date)}? This cannot be undone -- the bill it was against will show as outstanding again.`
      )
    )
      return
    setDeletingId(entry.id)
    setError('')
    const { error } = await supabase.from('customer_payments').delete().eq('id', entry.id)
    setDeletingId(null)
    if (error) {
      setError(error.message)
      return
    }
    load()
  }

  const exportColumns = [
    { key: 'date', label: 'Date' },
    { key: 'customer', label: 'Customer' },
    { key: 'amount', label: 'Amount', money: true },
    { key: 'method', label: 'Method' },
    { key: 'source', label: combine ? 'Entries' : 'Recorded As' },
    { key: 'bill', label: 'Bill No' },
    { key: 'note', label: 'Note' },
  ]
  const exportRows = shown.length
    ? [
        ...shown.map((e) => ({
          date: formatDate(e.date),
          customer: e.customer,
          amount: e.amount,
          method: e.method,
          source: combine ? String(e.count) : e.sourceLabel,
          bill: combine ? e.bills.join(', ') : e.billNo,
          note: combine ? '' : e.note,
        })),
        { date: '', customer: 'TOTAL', amount: total(shown), method: '', source: '', bill: '', note: '' },
      ]
    : []

  return (
    <div className="card">
      <div className="toolbar" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>Payment History</h3>
        <ExportButtons title={`Customer Payments ${formatDate(from)} - ${formatDate(to)}`} filename="customer_payments" columns={exportColumns} rows={exportRows} />
      </div>

      <div className="form-grid no-print">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label>
          Customer
          <select value={customer} onChange={(e) => setCustomer(e.target.value)}>
            <option value="">All</option>
            {customerNames.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Method
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">All</option>
            <option>Bank</option>
            <option>Cash</option>
            <option>{METHOD_NOT_RECORDED}</option>
          </select>
        </label>
        <label>
          Find amount, customer or bill
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. 450.00" />
        </label>
      </div>
      <div className="no-print" style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', margin: '0.75rem 0' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <input type="checkbox" checked={includeSales} onChange={(e) => setIncludeSales(e.target.checked)} />
          Include bills paid at the time of sale
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} />
          Combine same customer on the same day
        </label>
      </div>

      <p style={{ margin: '0 0 0.75rem' }}>
        <strong>{shown.length}</strong> {shown.length === 1 ? 'entry' : 'entries'} · Bank <strong>{formatMoney(bankTotal)}</strong> · Cash{' '}
        <strong>{formatMoney(cashTotal)}</strong> · All <strong>{formatMoney(total(shown))}</strong>
      </p>

      {error && <div className="inline-error">{error}</div>}
      {!rangeValid ? (
        <p className="muted">Choose a From date that is not after the To date.</p>
      ) : loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th>Method</th>
                <th>{combine ? 'Entries' : 'Recorded As'}</th>
                <th>Bill No</th>
                {!combine && <th>Note</th>}
                {!combine && <th></th>}
              </tr>
            </thead>
            <tbody>
              {combine
                ? shown.map((g) => (
                    <tr key={g.key}>
                      <td>{formatDate(g.date)}</td>
                      <td>{g.customer}</td>
                      <td style={{ textAlign: 'right' }}>{formatMoney(g.amount)}</td>
                      <td>{g.method}</td>
                      <td>{g.count}</td>
                      <td>{g.bills.join(', ')}</td>
                    </tr>
                  ))
                : shown.map((e) => {
                    const isPayment = e.source === 'payment'
                    const editing = isPayment && editingId === e.id
                    return (
                      <tr key={e.key}>
                        <td>{editing ? <input type="date" value={editDateDraft} onChange={(ev) => setEditDateDraft(ev.target.value)} /> : formatDate(e.date)}</td>
                        <td>{e.customer}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(e.amount)}</td>
                        <td>
                          {editing ? (
                            <select value={editTypeDraft} onChange={(ev) => setEditTypeDraft(ev.target.value)}>
                              <option>Cash</option>
                              <option>Bank</option>
                            </select>
                          ) : (
                            e.method
                          )}
                        </td>
                        <td>
                          {e.sourceLabel}
                          {duplicates.has(e.key) && (
                            <>
                              {' '}
                              <span className="tag tag-danger">Possible duplicate</span>
                            </>
                          )}
                        </td>
                        <td>{e.billNo || '—'}</td>
                        <td>{e.note}</td>
                        <td className="no-print">
                          {!isPayment ? null : editing ? (
                            <>
                              <button className="btn-secondary" disabled={savingEdit} onClick={() => handleSaveEdit(e.id)}>
                                {savingEdit ? 'Saving…' : 'Save'}
                              </button>{' '}
                              <button className="btn-secondary" disabled={savingEdit} onClick={() => setEditingId(null)}>
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button className="btn-secondary" onClick={() => startEdit(e)}>
                                Edit
                              </button>{' '}
                              {isAdmin && (
                                <button className="btn-danger" disabled={deletingId === e.id} onClick={() => handleDelete(e)}>
                                  {deletingId === e.id ? 'Deleting…' : 'Delete'}
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    )
                  })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="muted">
                    Nothing found. Widen the dates or clear the filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
