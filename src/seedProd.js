import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDb } from "./config/db.js";
import { SETTINGS_KEY } from "./models/constants.js";
import { SiteSettings, User } from "./models/index.js";

const BCRYPT_ROUNDS = 12;

const adminSchema = z.object({
  ADMIN_NAME: z.string().trim().min(2).max(80),
  ADMIN_EMAIL: z.email().transform((value) => value.toLowerCase()),
  ADMIN_PASSWORD: z.string().min(8).max(128),
  ADMIN_PHONE: z
    .string()
    .regex(/^[6-9]\d{9}$/, "ADMIN_PHONE must be a 10-digit Indian mobile number"),
});

const PROD_SETTINGS = {
  key: SETTINGS_KEY,
  centerName: "ElectroFix EV Care",
  address: {
    line1: "Plot No 4, Vijay Singh Pathik Nagar, Jan Path",
    line2: "Vikas Nagar, Pratik Nagar, Jhotwara",
    city: "Jaipur",
    state: "Rajasthan",
    postalCode: "302012",
  },
  phone: "9529948612",
  extraPhones: ["7300072777", "6375920306"],
  instagram: "https://www.instagram.com/electrofix_ev_care",
  mapsUrl: "",
  operatingHours: {
    days: "Monday-Saturday",
    open: "09:00",
    close: "19:00",
  },
  slotCapacity: 2,
  banners: [],
  announcements: [],
  gstPercent: 18,
  defaultLaborCharge: 15000,
  serviceDepositAmount: 0,
};

function safeMessage(error) {
  const message = error instanceof Error ? error.message : "Production seed failed";
  return message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://***");
}

function readAdmin() {
  const parsed = adminSchema.safeParse({
    ADMIN_NAME: process.env.ADMIN_NAME,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_PHONE: process.env.ADMIN_PHONE,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => {
        const key = issue.path.join(".") || "admin";
        return `${key}: ${issue.message}`;
      })
      .join("; ");
    console.error(`Invalid admin seed environment: ${details}`);
    process.exit(1);
  }

  return parsed.data;
}

async function createIfMissing(Model, filter, doc) {
  const existing = await Model.findOne(filter);
  if (existing) return false;

  try {
    await Model.create(doc);
    return true;
  } catch (error) {
    if (error?.code === 11000) {
      const found = await Model.findOne(filter);
      if (found) return false;
    }
    throw error;
  }
}

async function seedProd(admin) {
  await Promise.all([User.init(), SiteSettings.init()]);

  const adminCreated = await createIfMissing(
    User,
    { email: admin.ADMIN_EMAIL },
    {
      name: admin.ADMIN_NAME,
      email: admin.ADMIN_EMAIL,
      phone: admin.ADMIN_PHONE,
      passwordHash: await bcrypt.hash(admin.ADMIN_PASSWORD, BCRYPT_ROUNDS),
      role: "admin",
      vehicles: [],
    }
  );

  const settingsCreated = await createIfMissing(
    SiteSettings,
    { key: SETTINGS_KEY },
    PROD_SETTINGS
  );

  const [adminCount, settingsCount] = await Promise.all([
    User.countDocuments({ email: admin.ADMIN_EMAIL }),
    SiteSettings.countDocuments({ key: SETTINGS_KEY }),
  ]);

  if (adminCount !== 1 || settingsCount !== 1) {
    throw new Error(
      `Production seed counts drifted: admin=${adminCount}, settings=${settingsCount}`
    );
  }

  console.log(
    `Production seed finished. admin ${adminCreated ? "created" : "already present"}, settings ${settingsCreated ? "created" : "already present"}.`
  );
}

const admin = readAdmin();

try {
  await connectDb();
  await seedProd(admin);
} catch (error) {
  console.error(`Production seed failed: ${safeMessage(error)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
