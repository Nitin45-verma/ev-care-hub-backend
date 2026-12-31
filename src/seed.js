import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDb } from "./config/db.js";
import { SETTINGS_KEY } from "./models/constants.js";
import {
  Appointment,
  Order,
  Part,
  SiteSettings,
  SlotBooking,
  User,
  WebhookEvent,
} from "./models/index.js";

const BCRYPT_ROUNDS = 12;

const adminSchema = z.object({
  ADMIN_NAME: z.string().trim().min(2).max(80),
  ADMIN_EMAIL: z.email().transform((value) => value.toLowerCase()),
  ADMIN_PASSWORD: z.string().min(8).max(128),
  ADMIN_PHONE: z
    .string()
    .regex(/^[6-9]\d{9}$/, "ADMIN_PHONE must be a 10-digit Indian mobile number"),
});

const SAMPLE_PARTS = [
  {
    title: "Ola S1 Front Brake Pad Set",
    slug: "ola-s1-front-brake-pad-set",
    sku: "EC-BRK-001",
    category: "BRAKE",
    vehicleType: "OLA_S1",
    description: "Front brake pad set for the Ola S1, used during routine brake service.",
    price: 89900,
    discountType: "NONE",
    discountValue: 0,
    quantity: 24,
    lowStockThreshold: 5,
    laborCharge: 15000,
    isReplacementAvailable: true,
  },
  {
    title: "Ola S1 Rear Tyre",
    slug: "ola-s1-rear-tyre",
    sku: "EC-TYR-002",
    category: "TYRE",
    vehicleType: "OLA_S1",
    description: "Rear tyre for the Ola S1. Mounting is available at the service center.",
    price: 249900,
    discountType: "PERCENT",
    discountValue: 10,
    quantity: 12,
    lowStockThreshold: 4,
    laborCharge: 20000,
    isReplacementAvailable: true,
  },
  {
    title: "EV Rickshaw Traction Battery 48V",
    slug: "ev-rickshaw-traction-battery-48v",
    sku: "EC-BAT-003",
    category: "BATTERY",
    vehicleType: "EV_RICKSHAW",
    description: "48V traction battery pack for an EV rickshaw. Installation includes a bay slot.",
    price: 2850000,
    discountType: "FLAT",
    discountValue: 50000,
    quantity: 4,
    lowStockThreshold: 5,
    laborCharge: 50000,
    isReplacementAvailable: true,
  },
  {
    title: "Universal 48V Charger 10A",
    slug: "universal-48v-charger-10a",
    sku: "EC-CHG-004",
    category: "CHARGER",
    vehicleType: "UNIVERSAL",
    description: "10A charger for 48V Ola and EV rickshaw packs. Sold for home use.",
    price: 349900,
    discountType: "NONE",
    discountValue: 0,
    quantity: 15,
    lowStockThreshold: 5,
    laborCharge: 0,
    isReplacementAvailable: false,
  },
  {
    title: "Ola S1 Motor Controller",
    slug: "ola-s1-motor-controller",
    sku: "EC-CTL-005",
    category: "CONTROLLER",
    vehicleType: "OLA_S1",
    description: "Replacement motor controller for the Ola S1.",
    price: 459900,
    discountType: "PERCENT",
    discountValue: 5,
    quantity: 8,
    lowStockThreshold: 3,
    laborCharge: 25000,
    isReplacementAvailable: true,
  },
  {
    title: "EV Rickshaw Hub Motor",
    slug: "ev-rickshaw-hub-motor",
    sku: "EC-MTR-006",
    category: "MOTOR",
    vehicleType: "EV_RICKSHAW",
    description: "Hub motor for an EV rickshaw drivetrain.",
    price: 1250000,
    discountType: "NONE",
    discountValue: 0,
    quantity: 6,
    lowStockThreshold: 2,
    laborCharge: 40000,
    isReplacementAvailable: true,
  },
  {
    title: "Universal LED Headlamp",
    slug: "universal-led-headlamp",
    sku: "EC-ELC-007",
    category: "ELECTRICAL",
    vehicleType: "UNIVERSAL",
    description: "LED headlamp assembly that fits Ola S1 and EV rickshaw lighting looms.",
    price: 129900,
    discountType: "FLAT",
    discountValue: 10000,
    quantity: 18,
    lowStockThreshold: 5,
    laborCharge: 10000,
    isReplacementAvailable: true,
  },
  {
    title: "Ola S1 Front Suspension",
    slug: "ola-s1-front-suspension",
    sku: "EC-SUS-008",
    category: "SUSPENSION",
    vehicleType: "OLA_S1",
    description: "Front suspension unit for the Ola S1.",
    price: 189900,
    discountType: "NONE",
    discountValue: 0,
    quantity: 10,
    lowStockThreshold: 3,
    laborCharge: 20000,
    isReplacementAvailable: true,
  },
  {
    title: "EV Rickshaw Side Panel",
    slug: "ev-rickshaw-side-panel",
    sku: "EC-BDY-009",
    category: "BODY",
    vehicleType: "EV_RICKSHAW",
    description: "Replacement side body panel for an EV rickshaw.",
    price: 79900,
    discountType: "PERCENT",
    discountValue: 15,
    quantity: 9,
    lowStockThreshold: 3,
    laborCharge: 30000,
    isReplacementAvailable: true,
  },
  {
    title: "Universal Periodic Service Kit",
    slug: "universal-periodic-service-kit",
    sku: "EC-KIT-010",
    category: "SERVICE_KIT",
    vehicleType: "UNIVERSAL",
    description: "Consumable kit for a periodic service on Ola S1 and EV rickshaw.",
    price: 59900,
    discountType: "NONE",
    discountValue: 0,
    quantity: 30,
    lowStockThreshold: 8,
    laborCharge: 15000,
    isReplacementAvailable: true,
  },
];

const DEFAULT_SETTINGS = {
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
  gstPercent: 18,
  defaultLaborCharge: 15000,
  serviceDepositAmount: 0,
};

function safeMessage(error) {
  const message = error instanceof Error ? error.message : "Seed failed";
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

async function seed(admin) {
  await Promise.all([
    User.init(),
    Part.init(),
    Appointment.init(),
    SlotBooking.init(),
    Order.init(),
    SiteSettings.init(),
    WebhookEvent.init(),
  ]);

  const adminCreated = await createIfMissing(User, { email: admin.ADMIN_EMAIL }, {
    name: admin.ADMIN_NAME,
    email: admin.ADMIN_EMAIL,
    phone: admin.ADMIN_PHONE,
    passwordHash: await bcrypt.hash(admin.ADMIN_PASSWORD, BCRYPT_ROUNDS),
    role: "admin",
    vehicles: [],
  });

  const settingsCreated = await createIfMissing(
    SiteSettings,
    { key: SETTINGS_KEY },
    DEFAULT_SETTINGS
  );

  let partsCreated = 0;
  for (const part of SAMPLE_PARTS) {
    const created = await createIfMissing(Part, { sku: part.sku }, {
      ...part,
      reservedQty: 0,
      images: [],
      isActive: true,
    });
    if (created) partsCreated += 1;
  }

  const [adminCount, settingsCount, partCount] = await Promise.all([
    User.countDocuments({ email: admin.ADMIN_EMAIL }),
    SiteSettings.countDocuments({ key: SETTINGS_KEY }),
    Part.countDocuments({ sku: { $in: SAMPLE_PARTS.map((part) => part.sku) } }),
  ]);

  if (adminCount !== 1 || settingsCount !== 1 || partCount !== SAMPLE_PARTS.length) {
    throw new Error(
      `Seed counts drifted: admin=${adminCount}, settings=${settingsCount}, parts=${partCount}`
    );
  }

  console.log(
    `Seed finished. admin ${adminCreated ? "created" : "already present"}, settings ${settingsCreated ? "created" : "already present"}, parts created ${partsCreated}, parts already present ${SAMPLE_PARTS.length - partsCreated}.`
  );
}

const admin = readAdmin();

try {
  await connectDb();
  await seed(admin);
} catch (error) {
  console.error(`Seed failed: ${safeMessage(error)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
