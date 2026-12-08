import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import validator from 'validator';
import User from '../models/User.js';

const run = async () => {
  const uri = process.env.MONGODB_URI;
  const emailRaw = process.argv[2] || process.env.DEFAULT_CEO_EMAIL;
  const password = process.argv[3] || process.env.DEFAULT_CEO_PASSWORD;

  if (!uri) {
    console.error('❌ MONGODB_URI is required.');
    process.exit(1);
  }

  if (!emailRaw || !password) {
    console.error('Usage: node scripts/seed-ceo.js <email> <strong-password>');
    console.error('Or set DEFAULT_CEO_EMAIL and DEFAULT_CEO_PASSWORD in .env');
    process.exit(1);
  }

  const email = validator.normalizeEmail(emailRaw) || emailRaw.trim().toLowerCase();
  if (!validator.isEmail(email)) {
    console.error('❌ Invalid email address.');
    process.exit(1);
  }

  if (
    !validator.isStrongPassword(password, {
      minLength: 8,
      minLowercase: 1,
      minUppercase: 1,
      minNumbers: 1,
      minSymbols: 1
    })
  ) {
    console.error(
      '❌ Password must be at least 8 characters and include uppercase, lowercase, number, and symbol.'
    );
    process.exit(1);
  }

  try {
    await mongoose.connect(uri);
    const existingCEO = await User.findOne({ role: 'ceo' });
    if (existingCEO) {
      console.log(`ℹ️  A CEO account already exists (${existingCEO.email}). No changes made.`);
      await mongoose.disconnect();
      process.exit(0);
    }

    const ceo = new User({
      name: 'CEO',
      email,
      password,
      role: 'ceo'
    });
    await ceo.save();
    console.log(`✅ Initial CEO account created for ${email}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to create CEO account:', error.message);
    try {
      await mongoose.disconnect();
    } catch {
      // ignore disconnect errors
    }
    process.exit(1);
  }
};

run();
