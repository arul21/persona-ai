import mongoose from 'mongoose';

export async function connectDatabase(uri = process.env.MONGO): Promise<void> {
  if (!uri) throw new Error('MONGO is required');
  await mongoose.connect(uri, { autoIndex: false });
}
