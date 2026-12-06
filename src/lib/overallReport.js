import { formatMoney } from './format'
import { COMPANY } from './companyInfo'

// Same confirmed anchor as Reports -> Bank Balance Ledger and Cash Credit
// Flow: S$10,000 cash+bank on hand as of 1 Aug 2026. Nothing earlier is
// tracked, so every month is chained forward from here.
export const OPENING_MONTH = '2026-08'
export const OPENING_BALANCE_AMOUNT = 10000

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

// Every 'YYYY-MM' from fromMonth to toMonth inclusive.
export function monthsBetween(fromMonth, toMonth) {
  const months = []
  let [y, m] = fromMonth.split('-').map(Number)
  const [toY, toM] = toMonth.split('-').map(Number)
  while (y < toY || (y === toY && m <= toM)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return months
}

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100

// Columns, in display order. Outflow columns are deducted in the Total
// Balance and shown in brackets.
export const OVERALL_COLUMNS = [
  { key: 'opening', label: 'Opening Balance', outflow: false },
  { key: 'sales', label: 'Actual Sales', outflow: false },
  { key: 'outstanding', label: 'Outstanding from Customers', outflow: true },
  { key: 'purchases', label: 'Purchases & Payments to Supplier', outflow: true },
  { key: 'daily', label: 'Daily Expenses', outflow: true },
  { key: 'monthly', label: 'Monthly Expenses', outflow: true },
  { key: 'payouts', label: 'Partner Payouts', outflow: true },
  { key: 'total', label: 'Total Balance', outflow: false },
]

// Accounting-statement convention: money going out (and a negative balance)
// is shown in parentheses. An outflow column holds the amount deducted, so a
// negative value there means money came IN (e.g. Outstanding net of old
// credit collected) and is shown plain, not bracketed.
export function formatOverallAmount(value, outflow) {
  const signed = outflow ? 0 - value : value
  return signed < 0 ? `(${formatMoney(-signed)})` : formatMoney(signed)
}

function signedForExcel(value, outflow) {
  if (value === 0) return 0
  return outflow ? -value : value
}

// One row per month from the opening month through toMonth, each chained
// from the month before:
//
//   Total = Opening + Actual Sales - Outstanding
//           - Purchases & Supplier Payments - Daily - Monthly - Partner Payouts
//
// - Actual Sales: every invoice raised in the month, Cash + Bank + Credit.
// - Outstanding: of THAT month's invoices, what is still unpaid TODAY -- each
//   bill's own unpaid balance minus every payment recorded against it,
//   whatever date it was received (pending and partly paid alike). This is
//   the same per-bill figure Reports -> Outstanding Payments and the Sale
//   Invoices list use, so the three always agree. It is then reduced by
//   payments received in the month that belong to NO bill tracked here
//   (bills dated before the opening month, or payments not linked to a
//   bill): that money is real cash in but can't be netted against any
//   bill's outstanding, so it comes off this figure instead. If those exceed
//   the month's unpaid amount the figure goes negative, i.e. net money in.
//   Because Outstanding is as of today, a month's Total Balance includes
//   money collected LATER on that month's bills; the latest month's balance
//   is the current expected bank balance.
//   outstandingGross / otherCollected keep the two parts separate so a
//   caller can show how the figure reconciles to the Outstanding Payments
//   report.
// - Purchases & Payments to Supplier: Cash/Bank purchase invoices plus
//   supplier payments (credit settled), same as the Bank Balance Ledger.
//
// ledgerClosing is the Bank Balance Ledger's own running balance at the end
// of toMonth, computed from the same data, so a caller can flag the (rare)
// cases where the two methods disagree -- e.g. cash taken at billing on a
// credit invoice, which the ledger doesn't count.
export function computeOverallMonths({
  openingMonth = OPENING_MONTH,
  openingBalance = OPENING_BALANCE_AMOUNT,
  toMonth,
  invoices,
  payments,
  purchaseInvoices,
  supplierPayments,
  expenses,
  payouts,
}) {
  const months = monthsBetween(openingMonth, toMonth)
  const add = (map, month, amount) => {
    map[month] = r2((map[month] ?? 0) + Number(amount))
  }

  const invoiceMonth = {}
  const sales = {}
  const cashBankSales = {}
  invoices.forEach((inv) => {
    const month = inv.date.slice(0, 7)
    invoiceMonth[inv.id] = month
    add(sales, month, inv.total)
    if (inv.payment_type !== 'Credit') add(cashBankSales, month, inv.total)
  })

  const paidAgainstInvoice = {}
  const otherCollected = {}
  const allPayments = {}
  payments.forEach((p) => {
    const month = p.date.slice(0, 7)
    add(allPayments, month, p.amount)
    if (p.invoice_id && invoiceMonth[p.invoice_id]) {
      paidAgainstInvoice[p.invoice_id] = r2((paidAgainstInvoice[p.invoice_id] ?? 0) + Number(p.amount))
    } else {
      add(otherCollected, month, p.amount)
    }
  })

  const outstandingGross = {}
  invoices.forEach((inv) => {
    const unpaid = r2(Math.max(Number(inv.balance) - (paidAgainstInvoice[inv.id] ?? 0), 0))
    if (unpaid > 0) add(outstandingGross, inv.date.slice(0, 7), unpaid)
  })

  const purchases = {}
  purchaseInvoices.forEach((p) => add(purchases, p.date.slice(0, 7), p.total))
  supplierPayments.forEach((p) => add(purchases, p.date.slice(0, 7), p.amount))

  const daily = {}
  const monthly = {}
  expenses.forEach((e) => add(e.scope === 'daily' ? daily : monthly, e.date.slice(0, 7), e.amount))

  const payoutTotals = {}
  payouts.forEach((p) => add(payoutTotals, p.date.slice(0, 7), p.amount))

  let open = openingBalance
  let ledger = openingBalance
  const rows = months.map((month) => {
    const row = {
      month,
      opening: r2(open),
      sales: sales[month] ?? 0,
      outstandingGross: outstandingGross[month] ?? 0,
      otherCollected: otherCollected[month] ?? 0,
      outstanding: r2((outstandingGross[month] ?? 0) - (otherCollected[month] ?? 0)),
      purchases: purchases[month] ?? 0,
      daily: daily[month] ?? 0,
      monthly: monthly[month] ?? 0,
      payouts: payoutTotals[month] ?? 0,
    }
    row.total = r2(
      row.opening + row.sales - row.outstanding - row.purchases - row.daily - row.monthly - row.payouts
    )
    open = row.total
    ledger = r2(
      ledger + (cashBankSales[month] ?? 0) + (allPayments[month] ?? 0) - row.purchases - row.daily - row.monthly - row.payouts
    )
    return row
  })

  return { rows, ledgerClosing: ledger }
}

// Consolidated row for a multi-month selection: opening of the first month,
// every flow summed, balance of the last month -- so it adds up the same way
// each month's row does.
export function summarizeRows(rows) {
  const first = rows[0]
  const last = rows[rows.length - 1]
  const sum = (key) => r2(rows.reduce((total, r) => total + r[key], 0))
  return {
    month: `Total ${monthLabel(first.month)} – ${monthLabel(last.month)}`,
    opening: first.opening,
    sales: sum('sales'),
    outstanding: sum('outstanding'),
    outstandingGross: sum('outstandingGross'),
    otherCollected: sum('otherCollected'),
    purchases: sum('purchases'),
    daily: sum('daily'),
    monthly: sum('monthly'),
    payouts: sum('payouts'),
    total: last.total,
  }
}

const BRAND = [122, 31, 31]
const LIGHT = [240, 232, 224]

// Landscape PDF: ten columns don't fit a portrait page legibly.
export async function exportOverallPdf({ rows, totalRow, rangeText }, filename) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const marginX = 14

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text(COMPANY.name, marginX, 16)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(90, 90, 90)
  doc.text(`UEN: ${COMPANY.uen}`, marginX, 21)
  doc.setTextColor(20, 20, 20)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.text('OVERALL REPORT', marginX, 30)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.text(`Period: ${rangeText}`, marginX, 36)
  doc.setFontSize(8.5)
  doc.setTextColor(110, 110, 110)
  doc.text(`Printed on ${new Date().toLocaleString('en-SG')}`, marginX, 41)
  doc.setTextColor(20, 20, 20)

  const toBodyRow = (row, totalStyle) => [
    { content: monthLabelOrText(row.month), styles: { ...totalStyle, fontStyle: 'bold' } },
    ...OVERALL_COLUMNS.map((c) => ({
      content: formatOverallAmount(row[c.key], c.outflow),
      styles: { ...totalStyle, halign: 'right', fontStyle: c.key === 'total' || totalStyle.fillColor ? 'bold' : 'normal' },
    })),
  ]
  const body = rows.map((r) => toBodyRow(r, {}))
  if (totalRow) body.push(toBodyRow(totalRow, { fillColor: LIGHT }))

  autoTable(doc, {
    startY: 46,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'Month',
        ...OVERALL_COLUMNS.map((c) => ({ content: c.label, styles: { halign: 'right' } })),
      ],
    ],
    body,
    styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: BRAND, valign: 'middle' },
    columnStyles: { 0: { cellWidth: 30 } },
    rowPageBreak: 'avoid',
  })

  const pageCount = doc.internal.getNumberOfPages()
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(140, 140, 140)
    doc.text(`${COMPANY.name} — Confidential`, marginX, pageHeight - 8)
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - marginX, pageHeight - 8, { align: 'right' })
  }
  doc.save(filename)
}

// Month keys ('2026-08') become 'August 2026'; the summary row's label is
// already text.
function monthLabelOrText(value) {
  return /^\d{4}-\d{2}$/.test(value) ? monthLabel(value) : value
}

// Excel: real numbers (outflows negative so the sheet can be summed), shown
// in brackets by the number format.
export async function exportOverallExcel({ rows, totalRow, rangeText }, filename) {
  const XLSX = await import('xlsx')
  const aoa = [
    [COMPANY.name],
    ['Overall Report'],
    [`Period: ${rangeText}`],
    [`Printed on ${new Date().toLocaleString('en-SG')}`],
    [],
    ['Month', ...OVERALL_COLUMNS.map((c) => `${c.label} (S$)`)],
  ]
  const headerRows = aoa.length
  const all = totalRow ? [...rows, totalRow] : rows
  all.forEach((row) => {
    aoa.push([monthLabelOrText(row.month), ...OVERALL_COLUMNS.map((c) => signedForExcel(row[c.key], c.outflow))])
  })

  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [{ wch: 36 }, ...OVERALL_COLUMNS.map(() => ({ wch: 20 }))]
  for (let r = headerRows; r < aoa.length; r++) {
    for (let c = 1; c <= OVERALL_COLUMNS.length; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })]
      if (cell) cell.z = '#,##0.00;(#,##0.00)'
    }
  }
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Overall Report')
  XLSX.writeFile(wb, filename)
}
