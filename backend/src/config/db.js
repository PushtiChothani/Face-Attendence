const mongoose = require("mongoose");

/**
 * Connect to MongoDB using Mongoose.
 * @param {string} mongoUri
 */
async function connectDB(mongoUri) {
  if (!mongoUri) {
    throw new Error("MONGO_URI environment variable is not defined.");
  }

  const conn = await mongoose.connect(mongoUri);
  console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  return conn;
}

module.exports = connectDB;
