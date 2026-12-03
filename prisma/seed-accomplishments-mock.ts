import crypto from 'node:crypto';
import { PrismaClient } from './generated/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { nanoid } from 'nanoid';

/**
 * Non-destructive additive mock data seeder for the Accomplishments & Hall of Fame tables.
 *
 * Designed to populate the newly introduced tables (`Accomplishment`, `HallOfFame`) and
 * award the canonical `Hall of Fame` in-platform `UserAchievement` on top of an existing
 * live database backup (such as `dev.db.bak`) WITHOUT modifying or deleting any existing
 * users, admins, profiles, bulletins, events, comments, donations, or prior achievements.
 *
 * Usage:
 *   DATABASE_URL="file:./dev.db.bak" npx tsx prisma/seed-accomplishments-mock.ts
 *   DATABASE_URL="file:./dev.db.bak" npx tsx prisma/seed-accomplishments-mock.ts --dry-run
 */

const rawDbUrl = process.env.DATABASE_URL || './dev.db';
const adapter = new PrismaBetterSqlite3({
  url: rawDbUrl,
});
const prisma = new PrismaClient({ adapter });

const HALL_OF_FAME_ACHIEVEMENT_SPEC = {
  id: 'hofAch1002',
  achievementCategory: 10002,
  achievementTier: 1,
  achievementTitle: 'Hall of Fame',
  achievementDescription: 'Featured in the SEA Alumni Association Hall of Fame.',
  achievementIcon: 'Trophy',
};

const DEGREE_BOARD_EXAMS: Record<string, string> = {
  BSME: 'Mechanical Engineer Licensure Examination',
  BSCE: 'Civil Engineer Licensure Examination',
  BSIE: 'Certified Industrial Engineer Examination',
  BSEE: 'Registered Electrical Engineer Licensure Examination',
  BSECE: 'Electronics Engineer Licensure Examination',
  BSCpE: 'Certified Computer Engineer Examination',
};

const NON_BOARD_TEMPLATES: Record<string, Array<{ title: string; details: string }>> = {
  'Postgraduate Studies': [
    {
      title: 'Completed Master of Engineering in Structural Systems',
      details: 'Graduated with thesis distinction focusing on resilient concrete structures across Visayas.',
    },
    {
      title: 'Completed M.S. in Renewable Energy Systems',
      details: 'Published graduate capstone on microgrid load balancing for island distribution grids.',
    },
    {
      title: 'Doctor of Engineering Candidate in Industrial Robotics',
      details: 'Advanced to doctoral candidacy with full graduate research fellowship.',
    },
  ],
  'Research Grant': [
    {
      title: 'DOST-PCIEERD Sustainable Infrastructure Grant',
      details: 'Lead investigator for a 24-month flood mitigation telemetry and sensor network grant.',
    },
    {
      title: 'ASEAN Green Manufacturing Innovation Grant',
      details: 'Awarded regional research funding for industrial thermal energy optimization.',
    },
    {
      title: 'IEEE Smart Grid Embedded Systems Grant',
      details: 'Co-authored funded research on low-cost substation fault diagnostics.',
    },
  ],
  'Speaking Immersion': [
    {
      title: 'Keynote Speaker at Visayas Engineering Summit',
      details: 'Delivered plenary address on AI-assisted engineering design and quality assurance.',
    },
    {
      title: 'Panelist at Philippine Semiconductor & Systems Forum',
      details: 'Shared industry perspectives on firmware reliability and automated hardware testing.',
    },
    {
      title: 'Guest Lecturer for USJ-R SEA Industry Immersion',
      details: 'Mentored senior engineering students on project management and professional ethics.',
    },
  ],
  'Award / Honor': [
    {
      title: 'Outstanding Young Engineer Award — Region VII',
      details: 'Recognized for community-centered engineering leadership and public infrastructure service.',
    },
    {
      title: 'Best Technical Paper Award — National Engineering Congress',
      details: 'Awarded first place among 85 peer-reviewed technical papers nationwide.',
    },
    {
      title: 'Corporate Innovation Excellence Medalist',
      details: 'Honored for spearheading zero-downtime plant automation upgrades.',
    },
  ],
  Other: [
    {
      title: 'Founded Cebu Open Hardware Makerspace',
      details: 'Established a community workshop supporting student and alumni engineering prototypes.',
    },
    {
      title: 'Published Engineering Board Review Handbook',
      details: 'Authored an open-access review problem set adopted by local licensure reviewees.',
    },
  ],
};

const BANNER_POOL: Array<string | null> = [
  '/images/bulletin-success.jpg',
  '/images/bulletin-image.jpg',
  '/images/events-conference.jpeg',
  null,
];

interface EntryPlan {
  category: string;
  status: 'Review' | 'Verified' | 'Dubious' | 'Rejected' | 'Archived';
  topnotcher?: boolean;
  rank?: number;
  rating?: number;
  templateIdx?: number;
}

interface BatchPlan {
  degreeAbbr: string;
  consent: 'full_name' | 'general_terms' | 'internal_only';
  educationStatus: '1' | '2' | '3' | '4' | '5';
  educationStatusOther?: string;
  daysAgo: number;
  entries: EntryPlan[];
}

const BATCH_PLANS: BatchPlan[] = [
  {
    degreeAbbr: 'BSME',
    consent: 'full_name',
    educationStatus: '1',
    daysAgo: 45,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: true, rank: 2, rating: 92.85 },
    ],
  },
  {
    degreeAbbr: 'BSCE',
    consent: 'general_terms',
    educationStatus: '2',
    daysAgo: 40,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: true, rank: 5, rating: 91.4 },
      { category: 'Postgraduate Studies', status: 'Verified', templateIdx: 0 },
    ],
  },
  {
    degreeAbbr: 'BSIE',
    consent: 'full_name',
    educationStatus: '3',
    daysAgo: 35,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: false, rating: 85.2 },
      { category: 'Research Grant', status: 'Review', templateIdx: 1 },
      { category: 'Speaking Immersion', status: 'Dubious', templateIdx: 0 },
    ],
  },
  {
    degreeAbbr: 'BSEE',
    consent: 'internal_only',
    educationStatus: '4',
    daysAgo: 30,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: true, rank: 8, rating: 90.15 },
      { category: 'Award / Honor', status: 'Verified', templateIdx: 0 },
      { category: 'Other', status: 'Review', templateIdx: 0 },
      { category: 'Postgraduate Studies', status: 'Archived', templateIdx: 1 },
    ],
  },
  {
    degreeAbbr: 'BSECE',
    consent: 'full_name',
    educationStatus: '5',
    educationStatusOther: 'Post-baccalaureate Diploma in Embedded Systems',
    daysAgo: 25,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: true, rank: 1, rating: 94.3 },
      { category: 'Research Grant', status: 'Verified', templateIdx: 2 },
      { category: 'Speaking Immersion', status: 'Verified', templateIdx: 1 },
      { category: 'Award / Honor', status: 'Review', templateIdx: 1 },
      { category: 'Other', status: 'Archived', templateIdx: 1 },
    ],
  },
  {
    degreeAbbr: 'BSCpE',
    consent: 'full_name',
    educationStatus: '2',
    daysAgo: 20,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: true, rank: 4, rating: 91.9 },
      { category: 'Award / Honor', status: 'Verified', templateIdx: 2 },
    ],
  },
  {
    degreeAbbr: 'BSEE',
    consent: 'general_terms',
    educationStatus: '1',
    daysAgo: 15,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: false, rating: 84.6 },
      { category: 'Speaking Immersion', status: 'Verified', templateIdx: 2 },
    ],
  },
  {
    degreeAbbr: 'BSCE',
    consent: 'full_name',
    educationStatus: '1',
    daysAgo: 10,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Review', topnotcher: true, rank: 9, rating: 89.75 },
      { category: 'Research Grant', status: 'Verified', templateIdx: 0 },
    ],
  },
  {
    degreeAbbr: 'BSME',
    consent: 'internal_only',
    educationStatus: '1',
    daysAgo: 7,
    entries: [
      { category: 'Board / Licensure Exam', status: 'Verified', topnotcher: false, rating: 82.4 },
    ],
  },
  {
    degreeAbbr: 'BSCpE',
    consent: 'general_terms',
    educationStatus: '3',
    daysAgo: 4,
    entries: [
      { category: 'Postgraduate Studies', status: 'Verified', templateIdx: 2 },
      { category: 'Other', status: 'Dubious', templateIdx: 0 },
      { category: 'Award / Honor', status: 'Rejected', templateIdx: 1 },
    ],
  },
];

interface HofSpec {
  degreeAbbr: string | null;
  status: 'Approved' | 'Pending' | 'Flagged' | 'Rejected' | 'Archived';
  linkIdx: number | null;
  titlePrefix: string;
  daysAgo: number;
  readTimeMinutes: number;
}

const HOF_SPECS: HofSpec[] = [
  { degreeAbbr: 'BSME', status: 'Approved', linkIdx: 0, titlePrefix: 'Mechanical Engineering Licensure Excellence', daysAgo: 40, readTimeMinutes: 4 },
  { degreeAbbr: 'BSCE', status: 'Approved', linkIdx: 1, titlePrefix: 'Civil Engineering Structural Distinction', daysAgo: 36, readTimeMinutes: 5 },
  { degreeAbbr: 'BSIE', status: 'Approved', linkIdx: 2, titlePrefix: 'Industrial Engineering Systems Innovation', daysAgo: 32, readTimeMinutes: 4 },
  { degreeAbbr: 'BSEE', status: 'Approved', linkIdx: 3, titlePrefix: 'Electrical Engineering Grid Leadership', daysAgo: 28, readTimeMinutes: 3 },
  { degreeAbbr: 'BSECE', status: 'Approved', linkIdx: 4, titlePrefix: 'Electronics Engineering Research Spotlight', daysAgo: 24, readTimeMinutes: 5 },
  { degreeAbbr: 'BSCpE', status: 'Approved', linkIdx: 5, titlePrefix: 'Computer Engineering Innovation Laureate', daysAgo: 20, readTimeMinutes: 4 },
  { degreeAbbr: null, status: 'Approved', linkIdx: 6, titlePrefix: 'SEA Alumni Association Outstanding Board Achiever', daysAgo: 18, readTimeMinutes: 4 },
  { degreeAbbr: null, status: 'Approved', linkIdx: null, titlePrefix: 'USJ-R School of Engineering & Architecture Centennial Honorees', daysAgo: 16, readTimeMinutes: 6 },
  { degreeAbbr: null, status: 'Approved', linkIdx: null, titlePrefix: 'SEA Alumni Industry Mentorship & Scholarship Pioneers', daysAgo: 14, readTimeMinutes: 5 },
  { degreeAbbr: 'BSCE', status: 'Approved', linkIdx: null, titlePrefix: 'Sustainable Visayas Bridge Engineering Recognition', daysAgo: 12, readTimeMinutes: 4 },
  { degreeAbbr: 'BSCpE', status: 'Approved', linkIdx: null, titlePrefix: 'Open-Source Embedded Telemetry Innovation Showcase', daysAgo: 10, readTimeMinutes: 3 },
  { degreeAbbr: 'BSME', status: 'Pending', linkIdx: 7, titlePrefix: 'Draft Spotlight: Thermal Energy Automation', daysAgo: 8, readTimeMinutes: 4 },
  { degreeAbbr: null, status: 'Pending', linkIdx: null, titlePrefix: 'Draft SEA-Wide Innovation Colloquium Feature', daysAgo: 7, readTimeMinutes: 3 },
  { degreeAbbr: 'BSEE', status: 'Flagged', linkIdx: 8, titlePrefix: 'Flagged Review: Power Systems Patent Milestone', daysAgo: 6, readTimeMinutes: 5 },
  { degreeAbbr: 'BSIE', status: 'Rejected', linkIdx: null, titlePrefix: 'Withdrawn Entry: Duplicate Citation Draft', daysAgo: 5, readTimeMinutes: 2 },
  { degreeAbbr: 'BSECE', status: 'Archived', linkIdx: null, titlePrefix: '2022 Archive: Regional Robotics Championship', daysAgo: 4, readTimeMinutes: 4 },
  { degreeAbbr: null, status: 'Archived', linkIdx: null, titlePrefix: '2021 Archive: SEA Alumni Founders Commemoration', daysAgo: 3, readTimeMinutes: 5 },
];

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const now = new Date();

  const [existingAccCount, existingHofCount] = await Promise.all([
    prisma.accomplishment.count(),
    prisma.hallOfFame.count(),
  ]);

  if (existingAccCount > 0 || existingHofCount > 0) {
    console.log(
      `[Additive Mock Seeder] Skipping because new tables already contain data (Accomplishment: ${existingAccCount}, HallOfFame: ${existingHofCount}). Existing database rows were NOT modified.`
    );
    return;
  }

  const [
    accStatuses,
    accCategories,
    contentStatuses,
    degrees,
    admins,
    activeUsers,
  ] = await Promise.all([
    prisma.accomplishmentStatus.findMany(),
    prisma.accomplishmentCategory.findMany(),
    prisma.contentStatus.findMany(),
    prisma.degree.findMany(),
    prisma.admin.findMany({ orderBy: { username: 'asc' } }),
    prisma.user.findMany({
      where: { userStatus: { statusName: { in: ['Regular', 'Official'] } } },
      include: { profile: { include: { degree: true } }, statistics: true },
      orderBy: { id: 'asc' },
    }),
  ]);

  if (accStatuses.length === 0 || accCategories.length === 0) {
    throw new Error(
      'Missing AccomplishmentStatus or AccomplishmentCategory lookup rows. Run `pnpm prisma:seed` (Safe Seed Mode) first.'
    );
  }
  if (contentStatuses.length === 0 || degrees.length === 0) {
    throw new Error('Missing ContentStatus or Degree lookup rows in target database.');
  }
  if (activeUsers.length === 0) {
    throw new Error('No Regular or Official users found in target database to attach accomplishments to.');
  }

  const accStatusByName = new Map(accStatuses.map(s => [s.statusName, s.id]));
  const accCatByName = new Map(accCategories.map(c => [c.categoryName, c.id]));
  const contentStatusByName = new Map(contentStatuses.map(s => [s.statusName, s.id]));
  const degreeByAbbr = new Map(degrees.map(d => [d.degreeAbbr, d]));

  for (const requiredStatus of ['Review', 'Verified', 'Dubious', 'Rejected', 'Archived']) {
    if (!accStatusByName.has(requiredStatus)) {
      throw new Error(`Missing required AccomplishmentStatus: ${requiredStatus}`);
    }
  }
  for (const requiredCat of [
    'Board / Licensure Exam',
    'Postgraduate Studies',
    'Research Grant',
    'Speaking Immersion',
    'Award / Honor',
    'Other',
  ]) {
    if (!accCatByName.has(requiredCat)) {
      throw new Error(`Missing required AccomplishmentCategory: ${requiredCat}`);
    }
  }

  // Group active users by degreeAbbr for representative cross-department assignment
  const usersByDegreeAbbr = new Map<string, typeof activeUsers>();
  for (const u of activeUsers) {
    const abbr = u.profile?.degree?.degreeAbbr;
    if (abbr) {
      const list = usersByDegreeAbbr.get(abbr) || [];
      list.push(u);
      usersByDegreeAbbr.set(abbr, list);
    }
  }
  const degreeCursor = new Map<string, number>();

  const pickUserForDegree = (abbr: string, fallbackIndex: number) => {
    const candidates = usersByDegreeAbbr.get(abbr);
    if (candidates && candidates.length > 0) {
      const idx = degreeCursor.get(abbr) ?? 0;
      degreeCursor.set(abbr, idx + 1);
      return candidates[idx % candidates.length];
    }
    return activeUsers[fallbackIndex % activeUsers.length];
  };

  if (dryRun) {
    console.log(
      `[Dry Run] Would populate ${BATCH_PLANS.reduce((sum, b) => sum + b.entries.length, 0)} Accomplishments across ${BATCH_PLANS.length} batches and ${HOF_SPECS.length} HallOfFame entries against ${activeUsers.length} existing active users in ${rawDbUrl}.`
    );
    return;
  }

  const summary = await prisma.$transaction(async (tx) => {
    // Ensure canonical Hall of Fame achievement exists
    let hofAchievement = await tx.achievement.findFirst({
      where: {
        achievementCategory: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementCategory,
        achievementTier: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementTier,
      },
    });
    if (!hofAchievement) {
      hofAchievement = await tx.achievement.create({
        data: HALL_OF_FAME_ACHIEVEMENT_SPEC,
      });
    }

    const defaultAdminId = admins[0]?.id ?? null;
    const createdAccomplishments: Array<{
      id: string;
      userId: string;
      title: string;
      details: string | null;
      publicationConsent: string;
      statusName: string;
      userName: string;
      batch: number | null;
      degreeAbbr: string;
    }> = [];

    for (let batchIdx = 0; batchIdx < BATCH_PLANS.length; batchIdx++) {
      const plan = BATCH_PLANS[batchIdx];
      const user = pickUserForDegree(plan.degreeAbbr, batchIdx);
      const userName = user.profile?.userName || 'SEA Alumnus';
      const userDegAbbr = user.profile?.degree?.degreeAbbr || plan.degreeAbbr;
      const userBatchYear = user.profile?.batch ?? 2020;
      const submissionBatchId = crypto.randomUUID();
      const submittedAt = new Date(now.getTime() - plan.daysAgo * 24 * 60 * 60 * 1000);
      const contactPhone = user.profile?.phone || '+63 917 555 0100';

      for (let eIdx = 0; eIdx < plan.entries.length; eIdx++) {
        const entry = plan.entries[eIdx];
        const isBoardExam = entry.category === 'Board / Licensure Exam';
        let title: string;
        let details: string;
        let examName: string | null = null;
        let examYear: number | null = null;
        let boardRank: number | null = null;
        let boardRating: number | null = null;

        if (isBoardExam) {
          examName = DEGREE_BOARD_EXAMS[userDegAbbr] || 'Philippine Engineering Licensure Examination';
          examYear = Math.min(Math.max(userBatchYear, 2015), now.getUTCFullYear());
          if (entry.topnotcher) {
            boardRank = entry.rank ?? 3;
            boardRating = entry.rating ?? 91.5;
            title = `Top ${boardRank} Placer — ${examYear} ${examName}`;
            details = `Placed Rank #${boardRank} nationally with a board rating of ${boardRating.toFixed(2)}% in the ${examYear} ${examName}.`;
          } else {
            boardRank = null;
            boardRating = entry.rating ?? 84.5;
            title = `Board Exam Passer — ${examYear} ${examName}`;
            details = `Successfully passed the ${examYear} ${examName} with a rating of ${boardRating.toFixed(2)}%.`;
          }
        } else {
          const pool = NON_BOARD_TEMPLATES[entry.category] || NON_BOARD_TEMPLATES.Other;
          const tpl = pool[(entry.templateIdx ?? eIdx) % pool.length];
          title = `${tpl.title} (${userDegAbbr})`;
          details = tpl.details;
        }

        const isReviewed = entry.status !== 'Review';
        const reviewDate = isReviewed
          ? new Date(submittedAt.getTime() + 2 * 24 * 60 * 60 * 1000)
          : null;
        const adminId = isReviewed
          ? (admins[(batchIdx + eIdx) % Math.max(1, admins.length)]?.id ?? defaultAdminId)
          : null;
        const adminNotes =
          entry.status === 'Verified'
            ? 'Verified against official PRC / institutional records.'
            : entry.status === 'Dubious'
              ? 'Pending clearer supporting documentation from alumnus.'
              : entry.status === 'Rejected'
                ? 'Submission rejected: could not be verified against official records.'
                : entry.status === 'Archived'
                  ? 'Archived after annual alumni reporting cycle.'
                  : null;

        const created = await tx.accomplishment.create({
          data: {
            id: nanoid(10),
            userId: user.id,
            accomplishmentStatusId: accStatusByName.get(entry.status)!,
            accomplishmentCategoryId: accCatByName.get(entry.category)!,
            submissionBatchId,
            title,
            details,
            submittedAt,
            reviewDate,
            adminId,
            adminNotes,
            contactPhone,
            educationStatus: plan.educationStatus,
            educationStatusOther: plan.educationStatusOther ?? null,
            publicationConsent: plan.consent,
            isBoardExam,
            examName,
            examYear,
            boardRank,
            boardRating,
            attachmentPath: null,
            attachmentOriginalName: null,
            attachmentMimeType: null,
            attachmentSize: null,
          },
        });

        createdAccomplishments.push({
          id: created.id,
          userId: user.id,
          title: created.title,
          details: created.details,
          publicationConsent: created.publicationConsent,
          statusName: entry.status,
          userName,
          batch: user.profile?.batch ?? null,
          degreeAbbr: userDegAbbr,
        });
      }
    }

    // Build consented pool (ONLY full_name / general_terms may be linked to HallOfFame)
    const consentedVerified = createdAccomplishments.filter(
      a => (a.publicationConsent === 'full_name' || a.publicationConsent === 'general_terms') && a.statusName === 'Verified'
    );
    const consentedOther = createdAccomplishments.filter(
      a => (a.publicationConsent === 'full_name' || a.publicationConsent === 'general_terms') && a.statusName !== 'Verified'
    );
    const linkPool = [...consentedVerified, ...consentedOther];

    let createdHofCount = 0;
    let newlyAwardedCount = 0;

    for (let i = 0; i < HOF_SPECS.length; i++) {
      const spec = HOF_SPECS[i];
      const linkedAcc = spec.linkIdx !== null && spec.linkIdx < linkPool.length ? linkPool[spec.linkIdx] : null;
      const deg = spec.degreeAbbr ? degreeByAbbr.get(spec.degreeAbbr) ?? null : null;
      const createdAt = new Date(now.getTime() - spec.daysAgo * 24 * 60 * 60 * 1000);
      const isReviewed = spec.status !== 'Pending';
      const reviewDate = isReviewed ? new Date(createdAt.getTime() + 12 * 60 * 60 * 1000) : null;
      const adminId = admins[i % Math.max(1, admins.length)]?.id ?? defaultAdminId;

      const title = linkedAcc ? `${spec.titlePrefix}: ${linkedAcc.title}` : spec.titlePrefix;
      const content = linkedAcc
        ? `The USJ-R School of Engineering and Architecture Alumni Association proudly honors ${
            linkedAcc.publicationConsent === 'full_name'
              ? linkedAcc.userName
              : `a USJ-R ${linkedAcc.degreeAbbr} Alumnus${linkedAcc.batch ? ` (Batch ${linkedAcc.batch})` : ''}`
          } for achieving ${linkedAcc.title}. ${linkedAcc.details || ''} This milestone exemplifies Recoletos engineering rigor, community service, and technical leadership.`.trim()
        : `Celebrating distinguished contributions across ${
            deg ? `the ${deg.degreeName} (${deg.degreeAbbr}) community` : 'the entire School of Engineering and Architecture (SEA) community'
          } at the University of San Jose - Recoletos. Honorees recognized in this Hall of Fame feature demonstrated sustained excellence in licensure performance, applied engineering research, industry leadership, and alumni mentorship.`;

      const adminNotes =
        spec.status === 'Approved'
          ? 'Approved for public Hall of Fame showcase.'
          : spec.status === 'Flagged'
            ? 'Please verify citation details prior to publishing.'
            : spec.status === 'Rejected'
              ? 'Superseded by a consolidated Hall of Fame feature.'
              : spec.status === 'Archived'
                ? 'Archived after annual Hall of Fame showcase rotation.'
                : null;

      await tx.hallOfFame.create({
        data: {
          id: nanoid(10),
          adminId,
          adminNotes,
          accomplishmentId: linkedAcc ? linkedAcc.id : null,
          contentStatusId: contentStatusByName.get(spec.status)!,
          degreeId: deg ? deg.id : null,
          createdAt,
          reviewDate,
          title,
          readTimeMinutes: spec.readTimeMinutes,
          content,
          bannerImage: BANNER_POOL[i % BANNER_POOL.length],
        },
      });
      createdHofCount++;

      // Idempotently award canonical Hall of Fame achievement for Approved linked entries
      if (spec.status === 'Approved' && linkedAcc) {
        const existingAward = await tx.userAchievement.findUnique({
          where: {
            userId_achievementId_achievementTier: {
              userId: linkedAcc.userId,
              achievementId: hofAchievement.id,
              achievementTier: hofAchievement.achievementTier,
            },
          },
        });
        if (!existingAward) {
          await tx.userAchievement.create({
            data: {
              id: nanoid(10),
              userId: linkedAcc.userId,
              achievementId: hofAchievement.id,
              achievementTier: hofAchievement.achievementTier,
              achievedDate: reviewDate ?? createdAt,
            },
          });
          await tx.userStatistic.upsert({
            where: { userId: linkedAcc.userId },
            update: { achievements: { increment: 1 } },
            create: { userId: linkedAcc.userId, achievements: 1 },
          });
          newlyAwardedCount++;
        }
      }
    }

    return {
      accomplishmentsCreated: createdAccomplishments.length,
      hallOfFameCreated: createdHofCount,
      hallOfFameAwardsGranted: newlyAwardedCount,
    };
  });

  // Ensure PRAGMA journal_mode = DELETE; remains intact
  await prisma.$executeRawUnsafe('PRAGMA journal_mode = DELETE;');

  console.log('[Additive Mock Seeder] Completed non-destructive population:', summary);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error('[Additive Mock Seeder] Failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
