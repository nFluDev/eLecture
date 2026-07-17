/**
 * AkademiQ admin CLI — university admin rights are granted ONLY from the
 * server terminal (project.md §4). Runs inside the Dokploy container too.
 *
 * Usage:
 *   npm run cli -- grant-admin --email kisi@mail.com --university "RECEP TAYYİP ERDOĞAN ÜNİVERSİTESİ"
 *   npm run cli -- revoke-admin --email kisi@mail.com --university "..."
 *   npm run cli -- list-users [--search metin]
 *   npm run cli -- list-memberships --university "..." | --email kisi@mail.com
 */
import '../config/config'; // loads .env before PrismaClient reads DATABASE_URL
import { PrismaClient } from '@prisma/client';
import { Command } from 'commander';

const prisma = new PrismaClient();
const program = new Command();

program.name('akademiq-cli').description('AkademiQ yönetim komutları');

async function findUserOrExit(email: string) {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });
  if (!user) {
    console.error(`HATA: '${email}' e-postasıyla kayıtlı kullanıcı bulunamadı.`);
    process.exit(1);
  }
  return user;
}

async function findUniversityOrExit(name: string) {
  const university = await prisma.university.findFirst({
    where: { name: { equals: name.trim(), mode: 'insensitive' } },
  });
  if (!university) {
    const similar = await prisma.university.findMany({
      where: { name: { contains: name.trim(), mode: 'insensitive' } },
      take: 5,
      select: { name: true },
    });
    console.error(`HATA: '${name}' adlı üniversite bulunamadı.`);
    if (similar.length > 0) {
      console.error('Benzer kayıtlar:');
      for (const s of similar) console.error(`  - ${s.name}`);
    }
    process.exit(1);
  }
  return university;
}

async function setRole(email: string, universityName: string, role: 'ADMIN' | 'EDITOR' | 'PARTICIPANT') {
  const user = await findUserOrExit(email);
  const university = await findUniversityOrExit(universityName);
  const membership = await prisma.membership.upsert({
    where: { userId_universityId: { userId: user.id, universityId: university.id } },
    update: { role },
    create: { userId: user.id, universityId: university.id, role },
  });
  await prisma.auditLog.create({
    data: {
      universityId: university.id,
      userId: user.id,
      action: 'CLI_ROLE_SET',
      details: { role, email: user.email, via: 'cli' },
    },
  });
  console.log(`OK: ${user.email} → ${university.name} [${membership.role}]`);
}

program
  .command('grant-admin')
  .description('Kullanıcıya bir üniversitede admin rolü ver')
  .requiredOption('--email <email>', 'Kullanıcı e-postası')
  .requiredOption('--university <name>', 'Üniversite resmi adı')
  .action(async (opts: { email: string; university: string }) => {
    await setRole(opts.email, opts.university, 'ADMIN');
  });

program
  .command('revoke-admin')
  .description('Admin rolünü geri al (üyelik editör olarak kalır)')
  .requiredOption('--email <email>', 'Kullanıcı e-postası')
  .requiredOption('--university <name>', 'Üniversite resmi adı')
  .action(async (opts: { email: string; university: string }) => {
    await setRole(opts.email, opts.university, 'EDITOR');
  });

program
  .command('set-role')
  .description('Üyelik rolünü doğrudan ayarla (ADMIN | EDITOR | PARTICIPANT)')
  .requiredOption('--email <email>', 'Kullanıcı e-postası')
  .requiredOption('--university <name>', 'Üniversite resmi adı')
  .requiredOption('--role <role>', 'ADMIN | EDITOR | PARTICIPANT')
  .action(async (opts: { email: string; university: string; role: string }) => {
    const role = opts.role.toUpperCase();
    if (!['ADMIN', 'EDITOR', 'PARTICIPANT'].includes(role)) {
      console.error('HATA: rol ADMIN, EDITOR veya PARTICIPANT olmalı.');
      process.exit(1);
    }
    await setRole(opts.email, opts.university, role as 'ADMIN' | 'EDITOR' | 'PARTICIPANT');
  });

program
  .command('set-kidr')
  .description('Üniversitenin KİDR Editörü lisansını aç/kapat')
  .requiredOption('--university <name>', 'Üniversite resmi adı')
  .requiredOption('--enabled <bool>', 'true | false')
  .action(async (opts: { university: string; enabled: string }) => {
    const university = await findUniversityOrExit(opts.university);
    const enabled = opts.enabled === 'true';
    await prisma.university.update({
      where: { id: university.id },
      data: { kidrEnabled: enabled },
    });
    await prisma.auditLog.create({
      data: {
        universityId: university.id,
        action: 'CLI_KIDR_ENTITLEMENT',
        details: { enabled, via: 'cli' },
      },
    });
    console.log(`OK: ${university.name} → KİDR ${enabled ? 'AÇIK' : 'KAPALI'}`);
  });

program
  .command('list-users')
  .description('Kullanıcıları listele')
  .option('--search <text>', 'E-posta / ad içinde ara')
  .action(async (opts: { search?: string }) => {
    const users = await prisma.user.findMany({
      where: opts.search
        ? {
            OR: [
              { email: { contains: opts.search, mode: 'insensitive' } },
              { firstName: { contains: opts.search, mode: 'insensitive' } },
              { lastName: { contains: opts.search, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'asc' },
      include: { memberships: { include: { university: true } } },
    });
    if (users.length === 0) {
      console.log('Kayıtlı kullanıcı yok.');
      return;
    }
    for (const u of users) {
      const verified = u.emailVerifiedAt ? 'doğrulanmış' : 'DOĞRULANMAMIŞ';
      console.log(`${u.email}  (${u.firstName} ${u.lastName}, ${verified})`);
      for (const m of u.memberships) {
        console.log(`    - ${m.university.name} [${m.role}]`);
      }
    }
    console.log(`Toplam: ${users.length} kullanıcı`);
  });

program
  .command('list-memberships')
  .description('Üyelikleri listele (üniversiteye veya kullanıcıya göre)')
  .option('--university <name>', 'Üniversite resmi adı')
  .option('--email <email>', 'Kullanıcı e-postası')
  .action(async (opts: { university?: string; email?: string }) => {
    if (!opts.university && !opts.email) {
      console.error('HATA: --university veya --email vermelisiniz.');
      process.exit(1);
    }
    const where: Record<string, unknown> = {};
    if (opts.university) {
      const university = await findUniversityOrExit(opts.university);
      where.universityId = university.id;
    }
    if (opts.email) {
      const user = await findUserOrExit(opts.email);
      where.userId = user.id;
    }
    const memberships = await prisma.membership.findMany({
      where,
      include: { user: true, university: true },
      orderBy: { createdAt: 'asc' },
    });
    if (memberships.length === 0) {
      console.log('Üyelik bulunamadı.');
      return;
    }
    for (const m of memberships) {
      console.log(`${m.user.email}  →  ${m.university.name}  [${m.role}]`);
    }
    console.log(`Toplam: ${memberships.length} üyelik`);
  });

program
  .parseAsync(process.argv)
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
