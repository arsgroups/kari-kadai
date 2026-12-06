import { formatDate, formatMoney } from './format'

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100

// Payments recorded from the Sales page carry an automatic "Payment for
// invoice ..." note that only repeats the bill number -- keep only a note
// someone actually typed.
function usefulNote(note) {
  return note && !/^Payment for invoice/i.test(note) ? note : ''
}

// How much of each bill dated in the chosen range was received by bank:
//   - a bill raised as "Bank" counts what was paid at billing (paid_amount,
//     normally the whole total), and
//   - any payment recorded as Bank against the bill (e.g. a credit bill later
//     settled by transfer via Sales -> Make Payment) counts on top.
// A Credit bill's own paid_amount isn't counted: the system doesn't record
// how that part-payment was made.
//
// unlinkedPayments are Bank payments recorded without a bill (Customers ->
// Payments form). They can't be tied to an invoice date, so they're reported
// separately, by the date they were received.
export function computeBankReceipts({ invoices, bankPayments, unlinkedPayments }) {
  const paymentsByInvoice = {}
  bankPayments.forEach((p) => {
    if (!paymentsByInvoice[p.invoice_id]) paymentsByInvoice[p.invoice_id] = []
    paymentsByInvoice[p.invoice_id].push(p)
  })

  const rows = []
  invoices.forEach((inv) => {
    const atBilling = inv.payment_type === 'Bank' ? r2(Number(inv.paid_amount)) : 0
    const payments = (paymentsByInvoice[inv.id] ?? []).filter((p) => Number(p.amount) > 0)
    const later = r2(payments.reduce((sum, p) => sum + Number(p.amount), 0))
    const total = r2(atBilling + later)
    if (total <= 0) return

    const remarks = []
    if (atBilling > 0) remarks.push('Paid by bank at billing')
    payments.forEach((p) => {
      const note = usefulNote(p.note)
      remarks.push(`Bank ${formatMoney(p.amount)} received ${formatDate(p.date)}${note ? ` - ${note}` : ''}`)
    })
    rows.push({
      id: inv.id,
      date: inv.date,
      invoiceNumber: inv.invoice_number ?? '',
      customer: inv.customers?.name ?? 'Counter Sale',
      invoiceTotal: Number(inv.total),
      atBilling,
      later,
      total,
      remarks: remarks.join('; '),
    })
  })
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNumber.localeCompare(b.invoiceNumber))

  const sum = (key) => r2(rows.reduce((total, r) => total + r[key], 0))
  const unlinked = unlinkedPayments
    .map((p) => ({
      id: p.id,
      date: p.date,
      customer: p.customers?.name ?? '—',
      amount: Number(p.amount),
      note: usefulNote(p.note),
    }))
    .sort((a, b) => a.date.localeCompare(b.date))

  return {
    rows,
    totals: { atBilling: sum('atBilling'), later: sum('later'), total: sum('total') },
    unlinked,
    unlinkedTotal: r2(unlinked.reduce((total, p) => total + p.amount, 0)),
  }
}
