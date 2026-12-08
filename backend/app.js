import express from 'express';
import cors from 'cors';

import {
  helmetConfig,
  generalLimiter,
  apiLimiter
} from './middleware/security.js';

import authRoutes from './routes/authRoutes.js';
import productRoutes from './routes/productRoutes.js';
import salesRoutes from './routes/salesRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import activityRoutes from './routes/activityRoutes.js';
import invoiceRoutes from './routes/invoiceRoutes.js';

export const createApp = () => {
  const app = express();

  const productionCorsOptions = {
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);

      const allowedOrigins = [
        'http://localhost:3000',
        'http://localhost:5173',
        'https://fadila-sales.vercel.app',
        'https://fadila-sales-system.vercel.app',
        /\.vercel\.app$/,
        process.env.FRONTEND_URL
      ].filter(Boolean);

      const isAllowed = allowedOrigins.some((allowedOrigin) => {
        if (allowedOrigin instanceof RegExp) {
          return allowedOrigin.test(origin);
        }
        return allowedOrigin === origin;
      });

      if (isAllowed) {
        callback(null, true);
      } else {
        console.warn(`⚠️  CORS blocked origin: ${origin}`);
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Content-Range', 'X-Content-Range'],
    maxAge: 600
  };

  app.use(helmetConfig);
  app.use(cors(productionCorsOptions));

  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: true, limit: '10kb' }));

  if (process.env.NODE_ENV !== 'test') {
    app.use((req, res, next) => {
      console.log(`${req.method} ${req.path} - Origin: ${req.headers.origin || 'No origin'}`);
      next();
    });
  }

  app.use('/api/', apiLimiter);

  app.use('/api/auth', authRoutes);
  app.use('/api/products', generalLimiter, productRoutes);
  app.use('/api/sales', generalLimiter, salesRoutes);
  app.use('/api/reports', generalLimiter, reportRoutes);
  app.use('/api/activities', generalLimiter, activityRoutes);
  app.use('/api/invoices', generalLimiter, invoiceRoutes);

  app.get('/', (req, res) => {
    res.json({
      message: 'Fadila Enterprise API - Secure & MongoDB',
      version: '2.0.0',
      status: 'Running',
      database: 'MongoDB',
      currency: 'Ghana Cedis (GH₵)',
      endpoints: {
        auth: '/api/auth',
        products: '/api/products',
        sales: '/api/sales',
        invoices: '/api/invoices',
        reports: '/api/reports',
        activities: '/api/activities'
      }
    });
  });

  app.get('/health', (req, res) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    });
  });

  // Error handling middleware
  app.use((err, req, res, next) => {
    const statusCode = err.statusCode || (res.statusCode === 200 ? 500 : res.statusCode);

    if (process.env.NODE_ENV !== 'test') {
      console.error('Error:', err.message);
      if (process.env.NODE_ENV !== 'production') {
        console.error('Stack:', err.stack);
      }
    }

    res.status(statusCode).json({
      message:
        process.env.NODE_ENV === 'production' && statusCode >= 500
          ? 'An error occurred. Please try again later.'
          : err.message,
      stack: process.env.NODE_ENV === 'production' ? null : err.stack
    });
  });

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({ message: 'Route not found' });
  });

  return app;
};

export default createApp();
