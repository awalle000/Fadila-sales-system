// Load dotenv FIRST before importing modules that read env vars
import dotenv from 'dotenv';
dotenv.config();

import cron from 'node-cron';
import { validateJwtSecret } from './config/env.js';
import { connectDB } from './config/db.js';
import app from './app.js';
import Product from './models/Product.js';
import Sale from './models/Sale.js';
import { formatCedis } from './utils/calculateProfit.js';
import { scheduleOverdueAlerts } from './utils/alertScheduler.js';

// Fail fast if JWT_SECRET is missing or insecure
try {
  validateJwtSecret();
} catch (error) {
  console.error(`❌ Startup configuration error: ${error.message}`);
  process.exit(1);
}

const PORT = process.env.PORT || 4000;

const startServer = async () => {
  await connectDB();

  // Automated low stock alerts - Daily at 8:00 AM
  cron.schedule('0 8 * * *', async () => {
    try {
      const lowStockProducts = await Product.find({
        $expr: { $lte: ['$quantityInStock', '$lowStockThreshold'] },
        isActive: true
      }).sort({ quantityInStock: 1 });

      if (lowStockProducts.length > 0) {
        console.log('\n⚠️  LOW STOCK ALERT ⚠️');
        console.log(`${lowStockProducts.length} product(s) are running low:\n`);
        lowStockProducts.forEach((product) => {
          const status = product.quantityInStock === 0 ? '🔴 OUT OF STOCK' : '🟡 LOW STOCK';
          console.log(
            `${status} - ${product.name}: ${product.quantityInStock} ${product.unit} (Threshold: ${product.lowStockThreshold})`
          );
        });
        console.log('\n');
      } else {
        console.log('✅ All products are well-stocked');
      }
    } catch (error) {
      console.error('Error checking stock levels:', error.message);
    }
  });

  // Daily sales summary - Daily at 6:00 PM
  cron.schedule('0 18 * * *', async () => {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      const stats = await Sale.aggregate([
        { $match: { saleDate: { $gte: today, $lt: tomorrow } } },
        {
          $group: {
            _id: null,
            transactions: { $sum: 1 },
            revenue: { $sum: { $ifNull: ['$finalAmount', '$totalAmount'] } },
            profit: { $sum: '$profit' },
            itemsSold: { $sum: '$quantitySold' }
          }
        }
      ]);

      const result = stats[0] || { transactions: 0, revenue: 0, profit: 0, itemsSold: 0 };

      console.log('\n📊 DAILY SALES SUMMARY');
      console.log(`Date: ${today.toDateString()}`);
      console.log(`Transactions: ${result.transactions}`);
      console.log(`Items Sold: ${result.itemsSold}`);
      console.log(`Revenue: ${formatCedis(result.revenue)}`);
      console.log(`Profit: ${formatCedis(result.profit)}\n`);
    } catch (error) {
      console.error('Error generating daily summary:', error.message);
    }
  });

  // Overdue credit invoice alerts - Daily at 9:00 AM
  scheduleOverdueAlerts();

  app.listen(PORT, () => {
    console.log('\n🚀 ============================================');
    console.log('   FADILA ENTERPRISE (MongoDB)');
    console.log(`   Server running on port ${PORT}`);
    console.log(`   Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('   Currency: Ghana Cedis (GH₵)');
    console.log('   ============================================');
    console.log('\n✅ Ready to accept requests!\n');
  });
};

startServer();
