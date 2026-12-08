import cron from 'node-cron';
import Invoice from '../models/Invoice.js';
import { ActivityLog } from '../models/ActivityLog.js';
import { formatCedis } from './calculateProfit.js';

// Check and log overdue credit invoices using current Invoice schema fields
export const checkOverdueInvoices = async () => {
  try {
    const currentDate = new Date();
    const overdueInvoices = await Invoice.find({
      paymentType: 'credit',
      status: 'pending',
      dueDate: { $ne: null, $lt: currentDate },
      remainingBalance: { $gt: 0 }
    })
      .populate('soldBy', 'name email')
      .sort({ dueDate: 1 });

    if (overdueInvoices.length > 0) {
      console.log('\n🚨 OVERDUE INVOICE ALERT 🚨');
      console.log(`${overdueInvoices.length} invoice(s) are overdue:\n`);

      for (const invoice of overdueInvoices) {
        const daysOverdue = Math.max(
          1,
          Math.floor((currentDate - new Date(invoice.dueDate)) / (1000 * 60 * 60 * 24))
        );
        console.log(
          `- Invoice ${invoice.receiptNumber}: ${invoice.customerName}, Remaining: ${formatCedis(invoice.remainingBalance)}, Days Overdue: ${daysOverdue}`
        );

        const userId = invoice.soldBy?._id || invoice.soldBy;
        if (userId) {
          await ActivityLog.create({
            user: userId,
            userName: 'System',
            action: 'OVERDUE_ALERT',
            details: `Invoice ${invoice.receiptNumber} (${invoice.customerName}) is ${daysOverdue} day(s) overdue. Remaining: ${formatCedis(invoice.remainingBalance)}`,
            ipAddress: 'System'
          });
        }
      }

      console.log('\n');
    }

    return overdueInvoices;
  } catch (error) {
    console.error('Error checking overdue invoices:', error.message);
    return [];
  }
};

// Schedule the cron job (runs daily at 9 AM)
export const scheduleOverdueAlerts = () => {
  return cron.schedule('0 9 * * *', () => {
    console.log('🔍 Checking for overdue invoices...');
    checkOverdueInvoices();
  });
};
