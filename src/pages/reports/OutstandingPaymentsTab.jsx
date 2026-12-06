import { Fragment, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { formatDate, formatMoney, toISODate } from '../../lib/format'
import { round2 } from '../../lib/gst'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { COMPANY } from '../../lib/companyInfo'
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

const NO_CUSTOMER = 'Counter Sale (no customer)'

// Outstanding is worked out per invoice exactly as the Sales -> Sale
// Invoices list does: the invoice's own balance (what was unpaid when it was
// raised) minus every customer_payments row recorded against that invoice,
// floored at zero -- so the two screens always agree. An invoice is Pending
// if nothing has come in against it, Partial if some has.
function buildRemarks(invoice, payments) {
  const parts = []
  if (Number(invoice.paid_amount) > 0) parts.push(`Paid ${formatMoney(invoice.paid_amount)} at billing`)
  payments.forEach((p) => {
    let text = `Received ${formatMoney(p.amount)} on ${formatDate(p.date)} (${p.payment_type})`
    // Payments recorded from the Sales page carry an automatic "Payment for
    // invoice ..." note that just repeats the bill number -- only keep a
    // note someone actually typed.
    if (p.note && !/^Payment for invoice/i.test(p.note)) text += ` - ${p.note}`
    parts.push(text)
  })
  return parts.length ? parts.join('; ') : 'No payment received'
}

export default function OutstandingPaymentsTab() {
  const [fromMonth, setFromMonth] = useState(currentMonthKey())
  const [toMonth, setToMonth] = useState(currentMonthKey())
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pdfError, setPdfError] = useState('')

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromMonth, toMonth])

  async function load() {
    if (!fromMonth || !toMonth || fromMonth > toMonth) {
      setCustomers([])
      setError(fromMonth > toMonth ? 'From Month must not be after To Month.' : '')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    const start = `${fromMonth}-01`
    const end = monthEnd(toMonth)
    try {
      // balance > 0 is a safe pre-filter: outstanding can never exceed it, so
      // an invoice with nothing unpaid at billing can't be outstanding now.
      const [invoices, payments] = await Promise.all([
        fetchAllRows(
          supabase
            .from('sale_invoices')
            .select('id, invoice_number, date, total, paid_amount, balance, customer_id, customers(name)')
            .gte('date', start)
            .lte('date', end)
            .gt('balance', 0)
            .order('date', { ascending: true })
            .order('id', { ascending: true })
        ),
        // Joined on the invoice's date instead of .in(<every id>), which
        // would overflow the request URL on a busy month.
        fetchAllRows(
          supabase
            .from('customer_payments')
            .select('id, invoice_id, date, amount, payment_type, note, sale_invoices!inner(date)')
            .not('invoice_id', 'is', null)
            .gte('sale_invoices.date', start)
            .lte('sale_invoices.date', end)
            .order('date', { ascending: true })
            .order('id', { ascending: true })
        ),
      ])

      const paymentsByInvoice = {}
      payments.forEach((p) => {
        if (!paymentsByInvoice[p.invoice_id]) paymentsByInvoice[p.invoice_id] = []
        paymentsByInvoice[p.invoice_id].push(p)
      })

      const byCustomer = {}
      invoices.forEach((inv) => {
        const invPayments = paymentsByInvoice[inv.id] ?? []
        const received = invPayments.reduce((sum, p) => sum + Number(p.amount), 0)
        const outstanding = round2(Math.max(Number(inv.balance) - received, 0))
        if (outstanding <= 0) return

        const key = inv.customer_id ?? 'none'
        if (!byCustomer[key]) {
          byCustomer[key] = { name: inv.customers?.name ?? NO_CUSTOMER, invoices: [], totalBilled: 0, totalOutstanding: 0 }
        }
        const group = byCustomer[key]
        const isPartial = outstanding < Number(inv.total) - 0.005
        group.invoices.push({
          id: inv.id,
          date: inv.date,
          invoiceNumber: inv.invoice_number,
          total: Number(inv.total),
          outstanding,
          status: isPartial ? 'Partial' : 'Pending',
          remarks: buildRemarks(inv, invPayments),
        })
        group.totalBilled = round2(group.totalBilled + Number(inv.total))
        group.totalOutstanding = round2(group.totalOutstanding + outstanding)
      })

      setCustomers(Object.values(byCustomer).sort((a, b) => b.totalOutstanding - a.totalOutstanding))
    } catch (e) {
      setError(e.message || 'Failed to load outstanding payments.')
      setCustomers([])
    }
    setLoading(false)
  }

  const grandOutstanding = useMemo(() => round2(customers.reduce((s, c) => s + c.totalOutstanding, 0)), [customers])
  const grandBilled = useMemo(() => round2(customers.reduce((s, c) => s + c.totalBilled, 0)), [customers])
  const billCount = useMemo(() => customers.reduce((s, c) => s + c.invoices.length, 0), [customers])

  const rangeText = fromMonth === toMonth ? monthLabel(fromMonth) : `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`
  const fileStem = `outstanding-payments-${fromMonth}${fromMonth === toMonth ? '' : `-to-${toMonth}`}`

  // Tree layout: a customer row carrying the consolidated figures, then that
  // customer's bills indented beneath it.
  async function downloadPdf() {
    setPdfError('')
    try {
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
      doc.text('OUTSTANDING PAYMENT REPORT', marginX, 30)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(10)
      doc.text(`Bills dated: ${rangeText}`, marginX, 36)
      doc.setFontSize(8.5)
      doc.setTextColor(110, 110, 110)
      doc.text(`Printed on ${new Date().toLocaleString('en-SG')}`, marginX, 41)
      doc.setTextColor(20, 20, 20)

      const CUSTOMER_FILL = [240, 232, 224]
      const customerCell = (content, extra = {}) => ({
        content,
        styles: { fontStyle: 'bold', fillColor: CUSTOMER_FILL, ...extra },
      })

      const body = []
      customers.forEach((c) => {
        body.push([
          customerCell(c.name, {}),
          customerCell(`${c.invoices.length} bill${c.invoices.length === 1 ? '' : 's'}`),
          customerCell(formatMoney(c.totalBilled), { halign: 'right' }),
          customerCell(formatMoney(c.totalOutstanding), { halign: 'right' }),
          customerCell(''),
          customerCell(''),
        ])
        c.invoices.forEach((inv) => {
          body.push([
            { content: formatDate(inv.date), styles: { cellPadding: { top: 1.8, bottom: 1.8, left: 9, right: 2 } } },
            inv.invoiceNumber ?? '',
            { content: formatMoney(inv.total), styles: { halign: 'right' } },
            { content: formatMoney(inv.outstanding), styles: { halign: 'right' } },
            inv.status,
            inv.remarks,
          ])
        })
      })
      body.push([
        { content: 'TOTAL OUTSTANDING', colSpan: 2, styles: { fontStyle: 'bold', fillColor: [122, 31, 31], textColor: 255 } },
        { content: formatMoney(grandBilled), styles: { fontStyle: 'bold', halign: 'right', fillColor: [122, 31, 31], textColor: 255 } },
        { content: formatMoney(grandOutstanding), styles: { fontStyle: 'bold', halign: 'right', fillColor: [122, 31, 31], textColor: 255 } },
        { content: '', colSpan: 2, styles: { fillColor: [122, 31, 31] } },
      ])

      autoTable(doc, {
        startY: 46,
        margin: { left: marginX, right: marginX },
        head: [
          [
            'Customer / Bill Date',
            'Bill No',
            { content: 'Total', styles: { halign: 'right' } },
            { content: 'Outstanding', styles: { halign: 'right' } },
            'Status',
            'Remarks',
          ],
        ],
        body: customers.length ? body : [[{ content: 'No outstanding payments for bills in this range.', colSpan: 6 }]],
        styles: { fontSize: 8.5, cellPadding: 1.8, overflow: 'linebreak' },
        headStyles: { fillColor: [122, 31, 31] },
        columnStyles: {
          0: { cellWidth: 52 },
          1: { cellWidth: 34 },
          2: { cellWidth: 30, halign: 'right' },
          3: { cellWidth: 30, halign: 'right' },
          4: { cellWidth: 20 },
        },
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
      doc.save(`${fileStem}.pdf`)
    } catch (e) {
      setPdfError(e.message || 'Failed to generate PDF.')
    }
  }

  // Same tree in the sheet: customer row (consolidated), bills beneath it
  // indented and set to outline level 1 so Excel can collapse them.
  async function downloadExcel() {
    setPdfError('')
    try {
      const XLSX = await import('xlsx')
      const aoa = [
        [COMPANY.name],
        ['Outstanding Payment Report'],
        [`Bills dated: ${rangeText}`],
        [`Printed on ${new Date().toLocaleString('en-SG')}`],
        [],
        ['Customer / Bill Date', 'Bill No', 'Total (S$)', 'Outstanding (S$)', 'Status', 'Remarks'],
      ]
      const levels = {}
      customers.forEach((c) => {
        aoa.push([c.name, `${c.invoices.length} bill${c.invoices.length === 1 ? '' : 's'}`, c.totalBilled, c.totalOutstanding, '', ''])
        c.invoices.forEach((inv) => {
          levels[aoa.length] = 1
          aoa.push([`    ${formatDate(inv.date)}`, inv.invoiceNumber ?? '', inv.total, inv.outstanding, inv.status, inv.remarks])
        })
      })
      aoa.push(['TOTAL OUTSTANDING', '', grandBilled, grandOutstanding, '', ''])

      const ws = XLSX.utils.aoa_to_sheet(aoa)
      ws['!cols'] = [{ wch: 34 }, { wch: 20 }, { wch: 16 }, { wch: 18 }, { wch: 10 }, { wch: 80 }]
      ws['!rows'] = aoa.map((_, r) => (levels[r] ? { level: levels[r] } : {}))
      for (let r = 6; r < aoa.length; r++) {
        ;[2, 3].forEach((c) => {
          const cell = ws[XLSX.utils.encode_cell({ r, c })]
          if (cell && typeof cell.v === 'number') cell.z = '#,##0.00'
        })
      }
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Outstanding')
      XLSX.writeFile(wb, `${fileStem}.xlsx`)
    } catch (e) {
      setPdfError(e.message || 'Failed to generate Excel file.')
    }
  }

  return (
    <div>
      <ReportPrintHeader title={`Outstanding Payment Report — ${rangeText}`} />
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
          Bills dated within the selected months that are still unpaid (Pending) or only partly paid (Partial),
          grouped by customer with the consolidated amount first and each bill beneath it. Outstanding is as of
          today, after every payment recorded against the bill — the same figure the Sale Invoices list shows.
        </p>
      </div>

      {error && <div className="inline-error">{error}</div>}
      {pdfError && <div className="inline-error no-print">Export failed: {pdfError}</div>}

      <div className="toolbar no-print">
        <div className="tile" style={{ margin: 0 }}>
          <div className="tile-label">Total Outstanding</div>
          <div className="tile-value">{formatMoney(grandOutstanding)}</div>
        </div>
        <div className="tile" style={{ margin: 0 }}>
          <div className="tile-label">Customers / Bills</div>
          <div className="tile-value">
            {customers.length} / {billCount}
          </div>
        </div>
        <button type="button" className="btn-secondary" disabled={!customers.length} onClick={downloadPdf}>
          Export PDF
        </button>
        <button type="button" className="btn-secondary" disabled={!customers.length} onClick={downloadExcel}>
          Export Excel
        </button>
        <button type="button" className="btn-secondary" disabled={!customers.length} onClick={() => window.print()}>
          Print
        </button>
      </div>

      <div className="card">
        {loading ? (
          <p className="muted">Loading…</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Customer / Bill Date</th>
                <th>Bill No</th>
                <th>Total</th>
                <th>Outstanding</th>
                <th>Status</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <Fragment key={c.name + c.invoices[0].id}>
                  <tr style={{ background: '#f4ede6', fontWeight: 700 }}>
                    <td>{c.name}</td>
                    <td>
                      {c.invoices.length} bill{c.invoices.length === 1 ? '' : 's'}
                    </td>
                    <td>{formatMoney(c.totalBilled)}</td>
                    <td>{formatMoney(c.totalOutstanding)}</td>
                    <td></td>
                    <td></td>
                  </tr>
                  {c.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td style={{ paddingLeft: '2rem' }}>{formatDate(inv.date)}</td>
                      <td>{inv.invoiceNumber}</td>
                      <td>{formatMoney(inv.total)}</td>
                      <td>{formatMoney(inv.outstanding)}</td>
                      <td>
                        <span className={inv.status === 'Partial' ? 'tag tag-warning' : 'tag tag-danger'}>{inv.status}</span>
                      </td>
                      <td>{inv.remarks}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {customers.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No outstanding payments for bills in this range.
                  </td>
                </tr>
              )}
            </tbody>
            {customers.length > 0 && (
              <tfoot>
                <tr style={{ fontWeight: 700 }}>
                  <td colSpan={2}>Total Outstanding</td>
                  <td>{formatMoney(grandBilled)}</td>
                  <td>{formatMoney(grandOutstanding)}</td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>
    </div>
  )
}
