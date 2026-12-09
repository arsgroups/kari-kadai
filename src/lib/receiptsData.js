import { supabase } from './supabaseClient'
import { fetchAllRows } from './fetchAllRows'
import { buildReceiptEntries, openBillsFrom } from './receipts'

// Every customer receipt dated within [from, to].
export async function fetchReceipts(from, to) {
  const byDate = (query) => query.gte('date', from).lte('date', to).order('date', { ascending: true }).order('id', { ascending: true })
  const [payments, sales] = await Promise.all([
    fetchAllRows(
      byDate(
        supabase
          .from('customer_payments')
          .select('id, date, amount, payment_type, note, customer_id, invoice_id, customers(name), sale_invoices(invoice_number, date)')
      )
    ),
    fetchAllRows(
      byDate(
        supabase
          .from('sale_invoices')
          .select('id, date, invoice_number, paid_amount, payment_type, customer_id, customers(name)')
          .gt('paid_amount', 0)
      )
    ),
  ])
  return buildReceiptEntries(payments, sales)
}

// Bills still unpaid today, all dates.
export async function fetchOpenBills() {
  const [invoices, linkedPayments] = await Promise.all([
    fetchAllRows(
      supabase
        .from('sale_invoices')
        .select('id, invoice_number, date, balance, customer_id, customers(name)')
        .gt('balance', 0)
        .order('date', { ascending: true })
        .order('id', { ascending: true })
    ),
    fetchAllRows(
      supabase.from('customer_payments').select('id, invoice_id, amount').not('invoice_id', 'is', null).order('id', { ascending: true })
    ),
  ])
  return openBillsFrom(invoices, linkedPayments)
}
