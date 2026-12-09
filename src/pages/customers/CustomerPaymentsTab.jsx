import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { toISODate } from '../../lib/format'
import PaymentHistory from './PaymentHistory'

const emptyForm = { date: toISODate(), customer_id: '', amount: '', payment_type: 'Cash', note: '' }

export default function CustomerPaymentsTab() {
  const [customers, setCustomers] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [savedCount, setSavedCount] = useState(0)

  useEffect(() => {
    supabase
      .from('customers')
      .select('id, name')
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => setCustomers(data ?? []))
  }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.customer_id || !form.amount) return
    setSaving(true)
    setError('')
    const { error } = await supabase.from('customer_payments').insert({
      date: form.date,
      customer_id: form.customer_id,
      amount: Number(form.amount),
      payment_type: form.payment_type,
      note: form.note || null,
    })
    setSaving(false)
    if (error) {
      setError(error.message)
      return
    }
    setForm({ ...emptyForm, date: form.date })
    setSavedCount((n) => n + 1)
  }

  return (
    <div>
      <div className="card">
        <h3>Record Payment Received</h3>
        <form className="form-grid" onSubmit={handleSubmit}>
          <label>
            Date
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
          </label>
          <label>
            Customer
            <select value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} required>
              <option value="">Select…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Amount (SGD)
            <input
              type="number"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              required
            />
          </label>
          <label>
            Payment Type
            <select value={form.payment_type} onChange={(e) => setForm({ ...form, payment_type: e.target.value })}>
              <option>Cash</option>
              <option>Bank</option>
            </select>
          </label>
          <label>
            Note
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          <button className="btn" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Record Payment'}
          </button>
        </form>
        {error && <div className="inline-error">{error}</div>}
      </div>

      <PaymentHistory refreshKey={savedCount} />
    </div>
  )
}
