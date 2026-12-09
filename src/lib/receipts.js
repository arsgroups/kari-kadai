// Pure logic for viewing money received from customers and checking it
// against a bank statement -- no I/O, so it can be tested on its own.
import { formatDate, formatMoney } from './format'

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100
const toCents = (n) => Math.round(Number(n) * 100)

export const METHOD_NOT_RECORDED = 'Not recorded'

// Everything received from customers, from both places it is stored:
//  - customer_payments rows (Record Payment, or Sales -> Make Payment), and
//  - bills paid at the time of sale (paid_amount on the invoice). These have
//    no payment row, yet a Bank sale still appears on the bank statement.
// A Credit bill's part-payment at billing has no recorded method.
export function buildReceiptEntries(payments, sales) {
  const fromPayments = payments.map((p) => ({
    key: `p:${p.id}`,
    id: p.id,
    source: 'payment',
    sourceLabel: p.invoice_id ? 'Payment on a bill' : 'Payment (no bill chosen)',
    date: p.date,
    amount: Number(p.amount),
    method: p.payment_type,
    customerId: p.customer_id ?? null,
    customer: p.customers?.name ?? '—',
    billNo: p.sale_invoices?.invoice_number ?? '',
    billDate: p.sale_invoices?.date ?? '',
    note: p.note && !/^Payment for invoice/i.test(p.note) ? p.note : '',
  }))
  const fromSales = sales
    .filter((s) => Number(s.paid_amount) > 0)
    .map((s) => {
      const isCredit = s.payment_type === 'Credit'
      return {
        key: `s:${s.id}`,
        id: s.id,
        source: 'sale',
        sourceLabel: isCredit ? 'Part-payment at billing' : `${s.payment_type} sale (paid at billing)`,
        date: s.date,
        amount: Number(s.paid_amount),
        method: isCredit ? METHOD_NOT_RECORDED : s.payment_type,
        customerId: s.customer_id ?? null,
        customer: s.customers?.name ?? 'Counter Sale',
        billNo: s.invoice_number ?? '',
        billDate: s.date,
        note: '',
      }
    })
  return [...fromPayments, ...fromSales].sort(
    (a, b) => b.date.localeCompare(a.date) || a.customer.localeCompare(b.customer) || a.key.localeCompare(b.key)
  )
}

// Payment rows that look like the same money keyed in twice: same customer,
// date, amount, method and bill.
export function findPossibleDuplicates(entries) {
  const seen = {}
  entries.forEach((e) => {
    if (e.source !== 'payment') return
    const sig = [e.customerId, e.date, toCents(e.amount), e.method, e.billNo].join('|')
    if (!seen[sig]) seen[sig] = []
    seen[sig].push(e.key)
  })
  return new Set(Object.values(seen).filter((keys) => keys.length > 1).flat())
}

// A number typed in the search box matches the exact amount; any text also
// matches customer, bill number or note.
export function matchesSearch(entry, query) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const asNumber = q.replace(/^(s\$|sgd|\$)\s*/, '').replace(/,/g, '')
  if (/^\d+(\.\d{1,2})?$/.test(asNumber) && toCents(asNumber) === toCents(entry.amount)) return true
  return [entry.customer, entry.billNo, entry.note].some((v) => v.toLowerCase().includes(q))
}

// One row per customer + day + method -- a bank transfer settling several
// bills shows on the statement as one amount.
export function combineByCustomerDay(entries) {
  const groups = {}
  entries.forEach((e) => {
    const key = [e.date, e.customerId ?? e.customer, e.method].join('|')
    if (!groups[key]) groups[key] = { key, date: e.date, customer: e.customer, method: e.method, amount: 0, count: 0, bills: [] }
    const g = groups[key]
    g.amount = r2(g.amount + e.amount)
    g.count += 1
    if (e.billNo) g.bills.push(e.billNo)
  })
  return Object.values(groups).sort((a, b) => b.date.localeCompare(a.date) || a.customer.localeCompare(b.customer))
}

// ---------------------------------------------------------------------------
// Bank statement lines
// ---------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function isoDate(y, m, d) {
  const year = y < 100 ? 2000 + y : y
  const date = new Date(Date.UTC(year, m - 1, d))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  return date.toISOString().slice(0, 10)
}

// Day comes before month (Singapore bank exports), e.g. 01/12/2026,
// 1-12-26, 2026-12-01, 1 Dec 2026, 01-Dec.
function findDate(text, defaultYear) {
  let m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/)
  if (m) return { iso: isoDate(+m[1], +m[2], +m[3]), match: m[0] }
  m = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/)
  if (m) return { iso: isoDate(+m[3], +m[2], +m[1]), match: m[0] }
  m = text.match(/\b(\d{1,2})[\s-]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[\s,-]+(\d{4}|\d{2}(?![\d.,])))?/i)
  if (m) return { iso: isoDate(m[3] ? +m[3] : defaultYear, MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]), match: m[0] }
  return null
}

const WHOLE_AMOUNT = /^[-+(]?\s*(?:s\$|sgd|\$)?\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*\)?\s*(?:cr|dr)?$/i
const DECIMAL_AMOUNT = /[-(]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?(?:\s*(?:cr|dr)\b)?/gi

const isDebit = (text) => /^\s*[-(]|-\d|\bdr$/i.test(text.trim())
const amountValue = (text) => Number(text.replace(/[^\d.]/g, ''))

// One statement line per row: a date and ONE credit amount, in any order, with
// an optional description. Rows copied from Excel (tab separated) are read
// cell by cell, so reference numbers in the description aren't mistaken for
// money. A line with two amounts (e.g. a balance column) is rejected rather
// than guessed at.
export function parseStatement(text, defaultYear = new Date().getFullYear()) {
  const lines = []
  const problems = []
  let ignoredDebits = 0
  text.split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim() || !/\d/.test(raw)) return
    const lineNo = index + 1
    const date = findDate(raw, defaultYear)
    if (!date || !date.iso) {
      problems.push({ lineNo, raw, reason: 'No date found (use day/month/year)' })
      return
    }
    const rest = raw.replace(date.match, ' ')
    let amounts = []
    let description = ''
    if (raw.includes('\t')) {
      const cells = rest.split('\t').map((c) => c.trim()).filter(Boolean)
      amounts = cells.filter((c) => WHOLE_AMOUNT.test(c))
      description = cells.filter((c) => !WHOLE_AMOUNT.test(c)).join(' ')
    } else {
      amounts = rest.match(DECIMAL_AMOUNT) ?? []
      if (!amounts.length) {
        const last = rest.trim().split(/\s+|,(?=\D)/).pop() ?? ''
        if (WHOLE_AMOUNT.test(last)) amounts = [last]
      }
      description = amounts.reduce((acc, a) => acc.replace(a, ' '), rest).replace(/[,;|]+/g, ' ').replace(/\s+/g, ' ').trim()
    }
    if (amounts.length !== 1) {
      problems.push({
        lineNo,
        raw,
        reason: amounts.length ? 'More than one amount - keep only the date and the credit amount' : 'No amount found',
      })
      return
    }
    if (isDebit(amounts[0])) {
      ignoredDebits += 1
      return
    }
    const amount = r2(amountValue(amounts[0]))
    if (!(amount > 0)) return
    lines.push({ id: lineNo, lineNo, date: date.iso, amount, description, raw })
  })
  return { lines, problems, ignoredDebits }
}

export function dayDiff(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000)
}

const GENERIC_WORDS = new Set(['pte', 'ltd', 'the', 'and', 'restaurant', 'shop', 'stall', 'store', 'sdn', 'bhd'])

function nameScore(customer, description) {
  const haystack = description.toLowerCase()
  return customer
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && haystack.includes(w)).length
}

// Sets of two or more same-customer, same-day entries -- one transfer that was
// keyed in as several payments.
function combinations(entries) {
  const groups = {}
  entries.forEach((e) => {
    if (!e.customerId) return
    const key = `${e.customerId}|${e.date}`
    if (!groups[key]) groups[key] = []
    groups[key].push(e)
  })
  const sets = []
  Object.values(groups).forEach((group) => {
    if (group.length < 2) return
    // Every subset for a handful of rows; just the whole day beyond that.
    if (group.length > 8) {
      sets.push(group)
      return
    }
    for (let mask = 1; mask < 1 << group.length; mask++) {
      const subset = group.filter((_, i) => mask & (1 << i))
      if (subset.length > 1) sets.push(subset)
    }
  })
  return sets.map((members) => ({
    members,
    date: members[0].date,
    customer: members[0].customer,
    cents: members.reduce((sum, m) => sum + toCents(m.amount), 0),
  }))
}

// Pairs each statement line with at most one recorded receipt (or one
// same-customer same-day combination), and each receipt with at most one line.
// Closest dates are matched first, so a line can't take another line's
// exact-date match.
export function matchStatement(lines, entries, { toleranceDays = 3 } = {}) {
  const bankish = entries.filter((e) => e.method === 'Bank' || e.method === METHOD_NOT_RECORDED)
  const sets = combinations(bankish)
  const used = new Set()
  const matches = {}

  for (let gap = 0; gap <= toleranceDays; gap++) {
    for (const combined of [false, true]) {
      lines.forEach((line) => {
        if (matches[line.id]) return
        const cents = toCents(line.amount)
        const pool = combined
          ? sets.filter((s) => s.cents === cents && s.members.every((m) => !used.has(m.key)))
          : bankish.filter((e) => !used.has(e.key) && toCents(e.amount) === cents).map((e) => ({ members: [e], date: e.date, customer: e.customer }))
        const candidates = pool.filter((c) => Math.abs(dayDiff(line.date, c.date)) === gap)
        if (!candidates.length) return
        const ranked = candidates
          .map((c) => ({
            ...c,
            score: nameScore(c.customer, line.description),
            recorded: c.members.every((m) => m.method === 'Bank') ? 1 : 0,
          }))
          .sort((a, b) => b.score - a.score || b.recorded - a.recorded || a.members.length - b.members.length)
        const best = ranked[0]
        best.members.forEach((m) => used.add(m.key))
        // "Check the customer" when another customer fits just as well.
        const rivals = ranked.filter((c) => c !== best && c.score === best.score && c.customer !== best.customer)
        matches[line.id] = { line, members: best.members, gap: dayDiff(best.date, line.date), uncertain: rivals.length > 0 }
      })
    }
  }

  const dates = lines.map((l) => l.date).sort()
  const first = dates[0]
  const last = dates[dates.length - 1]
  return {
    matched: lines.filter((l) => matches[l.id]).map((l) => matches[l.id]),
    notFound: lines.filter((l) => !matches[l.id]),
    // Recorded as Bank inside the statement's own date span, but no line for it.
    notOnStatement: bankish.filter((e) => e.method === 'Bank' && !used.has(e.key) && e.date >= first && e.date <= last),
    usedKeys: used,
  }
}

// Unpaid amount per bill: its own unpaid balance less every payment recorded
// against it -- the same rule as the Outstanding Payments report.
export function openBillsFrom(invoices, linkedPayments) {
  const paid = {}
  linkedPayments.forEach((p) => {
    paid[p.invoice_id] = r2((paid[p.invoice_id] ?? 0) + Number(p.amount))
  })
  return invoices
    .map((i) => ({
      billNo: i.invoice_number ?? '',
      date: i.date,
      customerId: i.customer_id ?? null,
      customer: i.customers?.name ?? 'Counter Sale',
      outstanding: r2(Math.max(Number(i.balance) - (paid[i.id] ?? 0), 0)),
    }))
    .filter((b) => b.outstanding > 0)
}

// Why might a statement credit be missing from the records?
export function explainMissing(line, entries, openBills, usedKeys) {
  const cents = toCents(line.amount)
  const hints = []
  const sameAmount = entries.filter((e) => toCents(e.amount) === cents)

  sameAmount
    .filter((e) => e.method === 'Cash' && Math.abs(dayDiff(e.date, line.date)) <= 7)
    .slice(0, 2)
    .forEach((e) => hints.push(`Recorded as CASH on ${formatDate(e.date)} for ${e.customer} - check the method`))
  sameAmount
    .filter((e) => e.method !== 'Cash' && !usedKeys.has(e.key))
    .slice(0, 2)
    .forEach((e) => hints.push(`Same amount recorded on ${formatDate(e.date)} for ${e.customer} - check the date`))
  if (sameAmount.some((e) => usedKeys.has(e.key))) {
    hints.push('Same amount is already matched to another statement line - a second payment may be unrecorded')
  }

  openBills
    .filter((b) => toCents(b.outstanding) === cents)
    .slice(0, 3)
    .forEach((b) => hints.push(`Unpaid bill ${b.billNo} (${b.customer}, ${formatDate(b.date)}) is exactly this amount`))

  const byCustomer = {}
  openBills.forEach((b) => {
    if (!b.customerId) return
    if (!byCustomer[b.customerId]) byCustomer[b.customerId] = { customer: b.customer, cents: 0, count: 0 }
    byCustomer[b.customerId].cents += toCents(b.outstanding)
    byCustomer[b.customerId].count += 1
  })
  Object.values(byCustomer).forEach((c) => {
    if (c.count > 1 && c.cents === cents) hints.push(`${c.customer} owes exactly this across ${c.count} unpaid bills`)
    else if (nameScore(c.customer, line.description) > 0) {
      hints.push(`${c.customer} (named in the description) owes ${formatMoney(c.cents / 100)} on ${c.count} bill${c.count === 1 ? '' : 's'}`)
    }
  })

  return hints.slice(0, 4)
}
