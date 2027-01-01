import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDb } from "./config/db.js";
import { SETTINGS_KEY } from "./models/constants.js";
import {
  Appointment,
  Enquiry,
  Order,
  Part,
  Scooter,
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
    compatibility: ["GEN1_S1", "GEN1_S1_PRO", "GEN2_S1_PRO"],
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
    compatibility: ["GEN1_S1", "GEN1_S1_PRO", "GEN2_S1_X", "GEN2_S1_X_PLUS", "GEN2_S1_PRO"],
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
    title: "Universal 48V Charger 10A",
    slug: "universal-48v-charger-10a",
    sku: "EC-CHG-004",
    category: "CHARGER",
    compatibility: ["UNIVERSAL"],
    description: "10A charger for 48V EV scooter packs. Sold for home use.",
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
    compatibility: ["GEN2_S1_PRO", "GEN3_S1_PRO"],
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
    title: "Universal LED Headlamp",
    slug: "universal-led-headlamp",
    sku: "EC-ELC-007",
    category: "ELECTRICAL",
    compatibility: ["UNIVERSAL"],
    description: "LED headlamp assembly for Ola S1 and universal EV scooter lighting looms.",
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
    compatibility: ["GEN1_S1", "GEN1_S1_PRO"],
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
    title: "Universal Periodic Service Kit",
    slug: "universal-periodic-service-kit",
    sku: "EC-KIT-010",
    category: "SERVICE_KIT",
    compatibility: ["UNIVERSAL"],
    description: "Consumable kit for a periodic service on Ola S1 and EV scooters.",
    price: 59900,
    discountType: "NONE",
    discountValue: 0,
    quantity: 30,
    lowStockThreshold: 8,
    laborCharge: 15000,
    isReplacementAvailable: true,
  },
];

const SAMPLE_SCOOTERS = [
  {
    name: "Ola S1 Pro",
    slug: "ola-s1-pro",
    brand: "Ola Electric",
    price: 13499900,
    colours: ["Matte White", "Jet Black", "Stellar Blue", "Amethyst"],
    rangeKm: 195,
    topSpeed: 120,
    chargingHours: 6.5,
    battery: "4 kWh Li-ion",
    description: "Flagship electric two-wheeler with 195 km IDC range and fast acceleration.",
    availability: "IN_STOCK",
  },
  {
    name: "Ola S1 Air",
    slug: "ola-s1-air",
    brand: "Ola Electric",
    price: 10649900,
    colours: ["Neon", "Coral Glam", "Midnight Blue", "Porcelain White"],
    rangeKm: 151,
    topSpeed: 90,
    chargingHours: 5,
    battery: "3 kWh Li-ion",
    description: "Lightweight city electric scooter built for daily commuting.",
    availability: "IN_STOCK",
  },
  {
    name: "Ola S1 X+",
    slug: "ola-s1-x-plus",
    brand: "Ola Electric",
    price: 9499900,
    colours: ["Red Velocity", "Vogue", "Liquid Silver"],
    rangeKm: 151,
    topSpeed: 90,
    chargingHours: 5,
    battery: "3 kWh Li-ion",
    description: "Practical electric two-wheeler with flat floorboard and spacious boot.",
    availability: "PRE_ORDER",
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
    Scooter.init(),
    Enquiry.init(),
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

  if (!settingsCreated) {
    await SiteSettings.updateOne(
      { key: SETTINGS_KEY },
      {
        $set: {
          centerName: DEFAULT_SETTINGS.centerName,
          address: DEFAULT_SETTINGS.address,
          phone: DEFAULT_SETTINGS.phone,
          extraPhones: DEFAULT_SETTINGS.extraPhones,
          instagram: DEFAULT_SETTINGS.instagram,
          "operatingHours.close": DEFAULT_SETTINGS.operatingHours.close,
        },
      }
    );
  }

  const deactivatedRickshawParts = await Part.updateMany(
    { vehicleType: "EV_RICKSHAW", isActive: true },
    { $set: { isActive: false } }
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

  let scootersCreated = 0;
  for (const scooter of SAMPLE_SCOOTERS) {
    const created = await createIfMissing(Scooter, { slug: scooter.slug }, {
      ...scooter,
      images: [],
      isActive: true,
    });
    if (created) scootersCreated += 1;
  }

  const [adminCount, settingsCount, partCount, scooterCount] = await Promise.all([
    User.countDocuments({ email: admin.ADMIN_EMAIL }),
    SiteSettings.countDocuments({ key: SETTINGS_KEY }),
    Part.countDocuments({ sku: { $in: SAMPLE_PARTS.map((part) => part.sku) } }),
    Scooter.countDocuments({ slug: { $in: SAMPLE_SCOOTERS.map((s) => s.slug) } }),
  ]);

  if (
    adminCount !== 1 ||
    settingsCount !== 1 ||
    partCount !== SAMPLE_PARTS.length ||
    scooterCount !== SAMPLE_SCOOTERS.length
  ) {
    throw new Error(
      `Seed counts drifted: admin=${adminCount}, settings=${settingsCount}, parts=${partCount}, scooters=${scooterCount}`
    );
  }

  console.log(
    `Seed finished. admin ${adminCreated ? "created" : "already present"}, settings ${settingsCreated ? "created" : "updated"}, parts created ${partsCreated}, rickshaw parts deactivated ${deactivatedRickshawParts.modifiedCount}, scooters created ${scootersCreated}.`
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
