import Tabs from '../components/Tabs'
import DashboardTab from './reports/DashboardTab'
import PnLTab from './reports/PnLTab'
import DrilldownTab from './reports/DrilldownTab'
import CustomerLedgerTab from './reports/CustomerLedgerTab'
import SupplierLedgerTab from './reports/SupplierLedgerTab'
import BankBalanceLedgerTab from './reports/BankBalanceLedgerTab'
import CashCreditFlowTab from './reports/CashCreditFlowTab'
import OverallReportTab from './reports/OverallReportTab'
import InventoryValuationTab from './reports/InventoryValuationTab'
import ItemMarginTab from './reports/ItemMarginTab'
import ChannelMarginTab from './reports/ChannelMarginTab'
import PromotionSpendTab from './reports/PromotionSpendTab'
import MonthEndReportTab from './reports/MonthEndReportTab'
import NetProfitReportTab from './reports/NetProfitReportTab'
import ExpensesReportTab from './reports/ExpensesReportTab'
import OutstandingPaymentsTab from './reports/OutstandingPaymentsTab'
import BankReceiptsTab from './reports/BankReceiptsTab'

export default function Reports() {
  return (
    <div className="page">
      <h1>Reports</h1>
      <Tabs
        tabs={[
          { key: 'dashboard', label: 'Dashboard', content: <DashboardTab /> },
          { key: 'month-end', label: 'Month End Report (GP)', content: <MonthEndReportTab /> },
          { key: 'net-profit', label: 'Profit Report', content: <NetProfitReportTab /> },
          { key: 'pnl', label: 'P&L', content: <PnLTab /> },
          { key: 'daily-expenses', label: 'Daily Expenses', content: <ExpensesReportTab scope="daily" /> },
          { key: 'monthly-expenses', label: 'Monthly Expenses', content: <ExpensesReportTab scope="monthly" /> },
          { key: 'item-margin', label: 'Item Margin', content: <ItemMarginTab /> },
          { key: 'channel-margin', label: 'Channel Sales & Margin', content: <ChannelMarginTab /> },
          { key: 'promotion-spend', label: 'Promotion Spend', content: <PromotionSpendTab /> },
          { key: 'drilldown', label: 'Drill-down Builder', content: <DrilldownTab /> },
          { key: 'outstanding-payments', label: 'Outstanding Payments', content: <OutstandingPaymentsTab /> },
          { key: 'bank-receipts', label: 'Bank Receipts', content: <BankReceiptsTab /> },
          { key: 'customer-ledger', label: 'Customer Ledger', content: <CustomerLedgerTab /> },
          { key: 'supplier-ledger', label: 'Supplier Ledger', content: <SupplierLedgerTab /> },
          { key: 'bank-balance', label: 'Bank Balance Ledger', content: <BankBalanceLedgerTab /> },
          { key: 'cash-credit-flow', label: 'Cash Credit Flow', content: <CashCreditFlowTab /> },
          { key: 'overall', label: 'Overall Report', content: <OverallReportTab /> },
          { key: 'valuation', label: 'Inventory Valuation', content: <InventoryValuationTab /> },
        ]}
      />
    </div>
  )
}
