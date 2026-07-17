import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';

const prisma = new PrismaClient();

const TR_MAP: Record<string, string> = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i',
  ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

export function slugify(name: string): string {
  return name
    .split('')
    .map((ch) => TR_MAP[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function main() {
  const filePath = join(__dirname, '..', '..', '..', 'universiteler.txt');
  const names = readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  console.log(`universiteler.txt: ${names.length} üniversite bulundu`);

  let created = 0;
  for (const name of names) {
    const result = await prisma.university.upsert({
      where: { name },
      update: {},
      create: { name, slug: slugify(name) },
    });
    if (result) created += 1;
  }

  await prisma.university.upsert({
    where: { name: 'DEMO ÜNİVERSİTESİ' },
    update: {},
    create: {
      name: 'DEMO ÜNİVERSİTESİ',
      slug: 'demo-universitesi',
      isDemo: true,
      kidrEnabled: true,
    },
  });

  const total = await prisma.university.count();
  console.log(`Seed tamam: ${created} üniversite işlendi, toplam ${total} kayıt (Demo dahil).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
