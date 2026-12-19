import { loadEnv } from '../config/env.js';
import { createDatabase } from './index.js';

const env = loadEnv();
const db = createDatabase(env.DB_PATH, true);
const clinics = db.clinics.listAll(true);
const holidays = db.holidays.listAll();
const faqs = db.knowledge.listFaqs(true);

console.log(
  `Database ready at ${env.DB_PATH}: ${clinics.length} clinics, ${holidays.length} holidays, ${faqs.length} FAQs.`,
);
db.client.close();
