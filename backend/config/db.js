import mongoose from 'mongoose';
import validator from 'validator';

let dbTopology = {
  checked: false,
  isReplicaSet: false,
  isMongos: false,
  setName: null
};

export const detectDbTopology = async (connection = mongoose.connection) => {
  if (!connection?.db) {
    dbTopology = { checked: false, isReplicaSet: false, isMongos: false, setName: null };
    return dbTopology;
  }

  const admin = connection.db.admin();
  let hello;
  try {
    hello = await admin.command({ hello: 1 });
  } catch {
    hello = await admin.command({ isMaster: 1 });
  }

  const isReplicaSet = Boolean(hello?.setName);
  const isMongos = hello?.msg === 'isdbgrid';

  dbTopology = {
    checked: true,
    isReplicaSet,
    isMongos,
    setName: hello?.setName || null
  };

  return dbTopology;
};

export const getDbTopology = () => dbTopology;

export const isTransactionSupported = async () => {
  if (!dbTopology.checked && mongoose.connection?.readyState === 1) {
    await detectDbTopology(mongoose.connection);
  }
  return Boolean(dbTopology.isReplicaSet || dbTopology.isMongos);
};

export const connectDB = async (uriOverride) => {
  try {
    const uri = uriOverride || process.env.MONGODB_URI;
    console.log('🔍 Connecting to MongoDB...');
    console.log('📍 MONGODB_URI configured:', !!uri);

    if (!uri) {
      throw new Error('MONGODB_URI is not defined in environment variables');
    }

    const conn = await mongoose.connect(uri);
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
    console.log(`📦 Database: ${conn.connection.name}`);

    const topology = await detectDbTopology(conn.connection);
    if (topology.isReplicaSet || topology.isMongos) {
      console.log(`🔄 Transactions enabled (Replica Set: ${topology.setName || 'mongos'})`);
    } else {
      console.warn(
        '⚠️  Connected to standalone MongoDB. Multi-document transactions (atomic POS checkout) require a replica set or MongoDB Atlas.'
      );
    }

    await ensureInitialCEO();
    return conn;
  } catch (error) {
    console.error('❌ MongoDB connection error:', error.message);
    process.exit(1);
  }
};

export const ensureInitialCEO = async () => {
  try {
    const User = (await import('../models/User.js')).default;

    const existingCEO = await User.exists({ role: 'ceo' });
    if (existingCEO) {
      return { created: false, reason: 'ceo_exists' };
    }

    const rawEmail = process.env.DEFAULT_CEO_EMAIL;
    const rawPassword = process.env.DEFAULT_CEO_PASSWORD;

    if (!rawEmail || !rawPassword) {
      console.warn(
        '⚠️  No CEO account exists and DEFAULT_CEO_EMAIL / DEFAULT_CEO_PASSWORD are not configured. Set them or run `node scripts/seed-ceo.js` to create the initial CEO account.'
      );
      return { created: false, reason: 'missing_env' };
    }

    const email = validator.normalizeEmail(rawEmail) || rawEmail.trim().toLowerCase();
    if (!validator.isEmail(email)) {
      console.error('❌ DEFAULT_CEO_EMAIL is not a valid email address. Skipping initial CEO creation.');
      return { created: false, reason: 'invalid_email' };
    }

    const isProd = process.env.NODE_ENV === 'production';
    const isStrong = validator.isStrongPassword(rawPassword, {
      minLength: 8,
      minLowercase: 1,
      minUppercase: 1,
      minNumbers: 1,
      minSymbols: 1
    });

    if (isProd && (rawPassword === 'Admin@123' || !isStrong)) {
      console.error(
        '❌ Refusing to seed initial CEO in production with a weak or default password. Configure a strong unique DEFAULT_CEO_PASSWORD.'
      );
      return { created: false, reason: 'weak_password' };
    }

    if (!isProd && rawPassword.length < 8) {
      console.error('❌ DEFAULT_CEO_PASSWORD must be at least 8 characters long.');
      return { created: false, reason: 'weak_password' };
    }

    const ceo = new User({
      name: 'CEO',
      email,
      password: rawPassword,
      role: 'ceo'
    });

    await ceo.save();
    console.log(`✅ Initial CEO account created for ${email}`);
    return { created: true, email };
  } catch (error) {
    console.error('❌ Error during initial CEO setup:', error.message);
    return { created: false, reason: 'error', error: error.message };
  }
};
