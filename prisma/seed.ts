import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from "./generated/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { nanoid } from 'nanoid';

import type {
  DegreeData,
  ConnectionStatusData,
  EventStatusData,
  ContentStatusData,
  UserStatusData,
  DonationStatusData,
  EventCategoryData,
  BulletinCategoryData,
  ProfileStatusData,
  LocationData,
  AchievementData,
  UserAchievementData,
  RecordData,
  DonationData,
  User,
  ProfileData,
  EventData,
  BulletinData,
  BulletinCommentData,
  UserStatisticsData,
  UserConnectionData,
  RSVPData,
} from '@/app/views/api';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || "./dev.db",
});

export const prisma = new PrismaClient({ adapter });

interface DbRawSchema {
  notificationType?: Array<{ id?: string; notificationTypeName: string }>;
  notificationTypes?: Array<{ id?: string; notificationTypeName: string }>;
  notifications?: Array<{ id?: string;[key: string]: unknown }>;
  degrees?: Array<Partial<DegreeData> & { degreeName: string; degreeAbbr: string }>;
  connectionStatuses?: Array<Partial<ConnectionStatusData> & { connectionName: string }>;
  contentStatuses?: Array<Partial<ContentStatusData> & { statusName: string }>;
  eventStatuses?: Array<Partial<EventStatusData> & { statusName: string }>;
  userStatuses?: Array<Partial<UserStatusData> & { statusName: string }>;
  donationStatuses?: Array<Partial<DonationStatusData> & { statusName: string }>;
  eventCategories?: Array<Partial<EventCategoryData> & { eventCategoryName: string }>;
  bulletinCategories?: Array<Partial<BulletinCategoryData> & { bulletinCategoryName: string }>;
  profileStatuses?: Array<Partial<ProfileStatusData> & { statusName: string }>;
  achievements?: Array<Partial<AchievementData> & {
    achievementCategory: number;
    achievementTier: number;
    achievementTitle: string;
    achievementDescription: string;
    achievementIcon: string;
  }>;
  users?: Array<Partial<User> & {
    userId: string;
    profileStatusId: string;
    userStatusId: string;
    recordId?: string;
  }>;
  userAuths?: Array<{
    userId: string;
    email: string;
    passwordHash: string;
    lastLogin: string;
  }>;
  records?: Array<Partial<RecordData> & {
    recordId?: string;
    userId: string;
    adminId?: string | null;
    userStatusId: string;
    dateCreated: string;
    description: string;
    dateExpires?: string | null;
  }>;
  profiles?: Array<Partial<ProfileData> & {
    userId: string;
    userName: string;
    degreeId: string;
  }>;
  userStatistics?: Array<Partial<UserStatisticsData> & {
    userId: string;
    dateRegistered: string;
  }>;
  userConnections?: Array<Partial<UserConnectionData> & {
    userId: string;
    friendId: string;
    connectionStatusId: string;
    dateUpdated: string;
  }>;
  userAchievements?: Array<Partial<UserAchievementData> & {
    userId: string;
    achievementId: string;
    achievementTier: number;
    achievedDate: string;
  }>;
  admins?: Array<{
    id?: string;
    username: string;
    passwordHash: string;
    lastLogin: string;
  }>;
  locations?: Array<Partial<LocationData>>;
  bulletins?: Array<Partial<BulletinData> & {
    userId?: string;
    authorId?: string;
    contentStatusId: string;
    bulletinCategoryId?: string;
    bulletinDate: string;
    title: string;
    readTimeMinutes?: number;
    content: string;
  }>;
  events?: Array<Partial<EventData> & {
    authorId: string;
    eventStatusId: string;
    eventCategoryId: string;
    eventDate: string;
    title: string;
    description: string;
  }>;
  comments?: Array<Partial<BulletinCommentData> & {
    userId: string;
    bulletinId: string;
    commentDate: string;
    comment: string;
  }>;
  donations?: Array<Partial<DonationData> & {
    donationReference: string;
    donationStatusId: string;
    donationDate: string;
    donationAmount: number;
    donationAnonymous: boolean;
    donationAmountPhp?: string | null;
    donationEmail?: string | null;
  }>;
  userRsvps?: Array<Partial<RSVPData> & {
    userId: string;
    eventId: string;
    isAttending: boolean | number;
    isValid?: boolean | number | null;
  }>;
  bulletinLikes?: Array<{
    id?: string;
    userId: string;
    bulletinId: string;
    isLiked: boolean;
  }>;
  commentLikes?: Array<{
    id?: string;
    userId: string;
    commentId: string;
    isLiked: boolean;
  }>;
  accomplishmentStatuses?: Array<{
    id?: string;
    statusName: string;
  }>;
  accomplishmentCategories?: Array<{
    id?: string;
    categoryName: string;
  }>;
  accomplishments?: Array<{
    id?: string;
    userId: string;
    accomplishmentStatusId: string;
    accomplishmentCategoryId: string;
    submissionBatchId: string;
    title: string;
    details?: string | null;
    submittedAt?: string;
    reviewDate?: string | null;
    adminId?: string | null;
    adminNotes?: string | null;
    contactPhone?: string | null;
    educationStatus?: string | null;
    educationStatusOther?: string | null;
    publicationConsent: string;
    isBoardExam?: boolean;
    examName?: string | null;
    examYear?: number | null;
    boardRank?: number | null;
    boardRating?: number | null;
    attachmentPath?: string | null;
    attachmentOriginalName?: string | null;
    attachmentMimeType?: string | null;
    attachmentSize?: number | null;
  }>;
  hallOfFame?: Array<{
    id?: string;
    adminId?: string | null;
    adminNotes?: string | null;
    accomplishmentId?: string | null;
    contentStatusId: string;
    degreeId?: string | null;
    createdAt?: string;
    reviewDate?: string | null;
    title: string;
    readTimeMinutes?: number;
    content: string;
    bannerImage?: string | null;
  }>;
}

function assignIds<T extends { id?: string }>(
  items: T[],
  referenceLists: Array<Array<Record<string, unknown>>>,
  idField: string
): (T & { id: string })[] {
  const ids = new Set<string>();
  for (const list of referenceLists) {
    for (const item of list || []) {
      const val = item[idField];
      if (typeof val === 'string' && val.length > 0) {
        ids.add(val);
      }
    }
  }
  const idArray = Array.from(ids);
  let idIndex = 0;
  return items.map((item: T) => {
    if (item.id) return item as T & { id: string };
    const assignedId = idIndex < idArray.length ? idArray[idIndex++] : nanoid(10);
    return { ...item, id: assignedId };
  });
}

const HALL_OF_FAME_ACHIEVEMENT = {
  id: 'hofAch1002',
  achievementCategory: 10002,
  achievementTier: 1,
  achievementTitle: 'Hall of Fame',
  achievementDescription: 'Featured in the SEA Alumni Association Hall of Fame.',
  achievementIcon: 'Trophy',
};

function withCanonicalAchievements(achievements: NonNullable<DbRawSchema['achievements']>) {
  const list = achievements.map(x => ({ ...x }));
  const hasHallOfFame = list.some(
    a =>
      a.achievementCategory === HALL_OF_FAME_ACHIEVEMENT.achievementCategory &&
      a.achievementTier === HALL_OF_FAME_ACHIEVEMENT.achievementTier
  );
  if (!hasHallOfFame) {
    list.push({ ...HALL_OF_FAME_ACHIEVEMENT });
  }
  return list;
}

async function main() {
  const dbPath = path.resolve(process.env.SEED_DB_JSON || 'db.json');
  const rawData = fs.readFileSync(dbPath, 'utf8');
  const db: DbRawSchema = JSON.parse(rawData);

  const forceReset = process.argv.includes('--force-reset');
  const hasEntityDataInDbJson =
    (db.users?.length ?? 0) > 0 ||
    (db.admins?.length ?? 0) > 0 ||
    (db.bulletins?.length ?? 0) > 0 ||
    (db.events?.length ?? 0) > 0 ||
    (db.accomplishments?.length ?? 0) > 0 ||
    (db.hallOfFame?.length ?? 0) > 0;
  const existingUserCount = await prisma.user.count();
  const existingAdminCount = await prisma.admin.count();
  const preserveExistingData =
    !forceReset && !hasEntityDataInDbJson && (existingUserCount > 0 || existingAdminCount > 0);

  console.log('Seeding Database...');

  if (preserveExistingData) {
    console.log(
      `[Safe Seed Mode] Detected ${existingUserCount} existing users and ${existingAdminCount} existing admins while db.json entity arrays are empty. Skipping deleteMany and upserting missing lookup rows...`
    );

    const accomplishmentStatuses = assignIds(
      (db.accomplishmentStatuses || []).map(as => ({ ...as })),
      [(db.accomplishments || []) as unknown as Record<string, unknown>[]],
      'accomplishmentStatusId'
    );
    for (const status of accomplishmentStatuses) {
      const existing = await prisma.accomplishmentStatus.findFirst({
        where: { OR: [{ id: status.id }, { statusName: status.statusName }] },
      });
      if (!existing) {
        await prisma.accomplishmentStatus.create({
          data: { id: status.id, statusName: status.statusName },
        });
      }
    }

    const accomplishmentCategories = assignIds(
      (db.accomplishmentCategories || []).map(ac => ({ ...ac })),
      [(db.accomplishments || []) as unknown as Record<string, unknown>[]],
      'accomplishmentCategoryId'
    );
    for (const category of accomplishmentCategories) {
      const existing = await prisma.accomplishmentCategory.findFirst({
        where: { OR: [{ id: category.id }, { categoryName: category.categoryName }] },
      });
      if (!existing) {
        await prisma.accomplishmentCategory.create({
          data: { id: category.id, categoryName: category.categoryName },
        });
      }
    }

    for (const degree of assignIds((db.degrees || []).map(d => ({ ...d })), [], 'degreeId')) {
      const existing = await prisma.degree.findFirst({
        where: { OR: [{ id: degree.id }, { degreeAbbr: degree.degreeAbbr }] },
      });
      if (!existing) {
        await prisma.degree.create({
          data: { id: degree.id, degreeName: degree.degreeName, degreeAbbr: degree.degreeAbbr },
        });
      }
    }

    for (const cs of assignIds((db.connectionStatuses || []).map(x => ({ ...x })), [], 'connectionStatusId')) {
      const existing = await prisma.connectionStatus.findFirst({
        where: { OR: [{ id: cs.id }, { connectionName: cs.connectionName }] },
      });
      if (!existing) {
        await prisma.connectionStatus.create({
          data: { id: cs.id, connectionName: cs.connectionName },
        });
      }
    }

    for (const es of assignIds((db.eventStatuses || []).map(x => ({ ...x })), [], 'eventStatusId')) {
      const existing = await prisma.eventStatus.findFirst({
        where: { OR: [{ id: es.id }, { statusName: es.statusName }] },
      });
      if (!existing) {
        await prisma.eventStatus.create({ data: { id: es.id, statusName: es.statusName } });
      }
    }

    for (const cs of assignIds((db.contentStatuses || []).map(x => ({ ...x })), [], 'contentStatusId')) {
      const existing = await prisma.contentStatus.findFirst({
        where: { OR: [{ id: cs.id }, { statusName: cs.statusName }] },
      });
      if (!existing) {
        await prisma.contentStatus.create({ data: { id: cs.id, statusName: cs.statusName } });
      }
    }

    for (const us of assignIds((db.userStatuses || []).map(x => ({ ...x })), [], 'userStatusId')) {
      const existing = await prisma.userStatus.findFirst({
        where: { OR: [{ id: us.id }, { statusName: us.statusName }] },
      });
      if (!existing) {
        await prisma.userStatus.create({ data: { id: us.id, statusName: us.statusName } });
      }
    }

    for (const ds of assignIds((db.donationStatuses || []).map(x => ({ ...x })), [], 'donationStatusId')) {
      const existing = await prisma.donationStatus.findFirst({
        where: { OR: [{ id: ds.id }, { statusName: ds.statusName }] },
      });
      if (!existing) {
        await prisma.donationStatus.create({ data: { id: ds.id, statusName: ds.statusName } });
      }
    }

    for (const ec of assignIds((db.eventCategories || []).map(x => ({ ...x })), [], 'eventCategoryId')) {
      const existing = await prisma.eventCategory.findFirst({
        where: { OR: [{ id: ec.id }, { eventCategoryName: ec.eventCategoryName }] },
      });
      if (!existing) {
        await prisma.eventCategory.create({
          data: { id: ec.id, eventCategoryName: ec.eventCategoryName },
        });
      }
    }

    for (const bc of assignIds((db.bulletinCategories || []).map(x => ({ ...x })), [], 'bulletinCategoryId')) {
      const existing = await prisma.bulletinCategory.findFirst({
        where: { OR: [{ id: bc.id }, { bulletinCategoryName: bc.bulletinCategoryName }] },
      });
      if (!existing) {
        await prisma.bulletinCategory.create({
          data: { id: bc.id, bulletinCategoryName: bc.bulletinCategoryName },
        });
      }
    }

    for (const ps of assignIds((db.profileStatuses || []).map(x => ({ ...x })), [], 'profileStatusId')) {
      const existing = await prisma.profileStatus.findFirst({
        where: { OR: [{ id: ps.id }, { statusName: ps.statusName }] },
      });
      if (!existing) {
        await prisma.profileStatus.create({ data: { id: ps.id, statusName: ps.statusName } });
      }
    }

    const rawNt = db.notificationType || db.notificationTypes || [];
    for (const nt of assignIds(rawNt.map(x => ({ ...x })), [], 'notificationTypeId')) {
      const existing = await prisma.notificationType.findFirst({
        where: { OR: [{ id: nt.id }, { notificationTypeName: nt.notificationTypeName }] },
      });
      if (!existing) {
        await prisma.notificationType.create({
          data: { id: nt.id, notificationTypeName: nt.notificationTypeName },
        });
      }
    }

    for (const ach of assignIds(withCanonicalAchievements(db.achievements || []), [], 'achievementId')) {
      const existing = await prisma.achievement.findFirst({
        where: {
          OR: [
            { id: ach.id },
            {
              achievementCategory: ach.achievementCategory,
              achievementTier: ach.achievementTier,
            },
          ],
        },
      });
      if (!existing) {
        await prisma.achievement.create({
          data: {
            id: ach.id,
            achievementCategory: ach.achievementCategory,
            achievementTier: ach.achievementTier,
            achievementTitle: ach.achievementTitle,
            achievementDescription: ach.achievementDescription,
            achievementIcon: ach.achievementIcon,
          },
        });
      }
    }

    console.log(
      `Preserved existing ${existingUserCount} users and ${existingAdminCount} admins; ensured lookup tables including AccomplishmentStatus & AccomplishmentCategory.`
    );
    return;
  }

  // Clear existing database tables in reverse dependency order
  await prisma.clefLog.deleteMany({});
  await prisma.hallOfFame.deleteMany({});
  await prisma.accomplishment.deleteMany({});
  await prisma.commentLike.deleteMany({});
  await prisma.bulletinLike.deleteMany({});
  await prisma.userAchievement.deleteMany({});
  await prisma.userConnection.deleteMany({});
  await prisma.userRsvp.deleteMany({});
  await prisma.comment.deleteMany({});
  await prisma.record.deleteMany({});
  await prisma.donation.deleteMany({});
  await prisma.bulletin.deleteMany({});
  await prisma.event.deleteMany({});
  await prisma.userStatistic.deleteMany({});
  await prisma.userAuth.deleteMany({});
  await prisma.profile.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.admin.deleteMany({});
  await prisma.location.deleteMany({});
  await prisma.notification.deleteMany({});
  await prisma.notificationType.deleteMany({});
  await prisma.profileStatus.deleteMany({});
  await prisma.bulletinCategory.deleteMany({});
  await prisma.eventCategory.deleteMany({});
  await prisma.donationStatus.deleteMany({});
  await prisma.userStatus.deleteMany({});
  await prisma.contentStatus.deleteMany({});
  await prisma.eventStatus.deleteMany({});
  await prisma.connectionStatus.deleteMany({});
  await prisma.degree.deleteMany({});
  await prisma.achievement.deleteMany({});
  await prisma.accomplishmentCategory.deleteMany({});
  await prisma.accomplishmentStatus.deleteMany({});

  const degrees = assignIds(
    (db.degrees || []).map(d => ({ ...d })),
    [
      (db.profiles || []) as unknown as Record<string, unknown>[],
      (db.hallOfFame || []) as unknown as Record<string, unknown>[],
    ],
    'degreeId'
  );
  for (const degree of degrees) {
    await prisma.degree.create({
      data: {
        id: degree.id,
        degreeName: degree.degreeName,
        degreeAbbr: degree.degreeAbbr,
      },
    });
  }

  const connectionStatuses = assignIds(
    (db.connectionStatuses || []).map(cs => ({ ...cs })),
    [(db.userConnections || []) as unknown as Record<string, unknown>[]],
    'connectionStatusId'
  );
  for (const connectionStatus of connectionStatuses) {
    await prisma.connectionStatus.create({
      data: {
        id: connectionStatus.id,
        connectionName: connectionStatus.connectionName,
      },
    });
  }

  const eventStatuses = assignIds(
    (db.eventStatuses || []).map(es => ({ ...es })),
    [(db.events || []) as unknown as Record<string, unknown>[]],
    'eventStatusId'
  );
  for (const eventStatus of eventStatuses) {
    await prisma.eventStatus.create({
      data: {
        id: eventStatus.id,
        statusName: eventStatus.statusName,
      },
    });
  }

  const contentStatuses = assignIds(
    (db.contentStatuses || []).map(cs => ({ ...cs })),
    [
      (db.bulletins || []) as unknown as Record<string, unknown>[],
      (db.hallOfFame || []) as unknown as Record<string, unknown>[],
    ],
    'contentStatusId'
  );
  for (const contentStatus of contentStatuses) {
    await prisma.contentStatus.create({
      data: {
        id: contentStatus.id,
        statusName: contentStatus.statusName,
      },
    });
  }

  const userStatuses = assignIds(
    (db.userStatuses || []).map(us => ({ ...us })),
    [
      (db.users || []) as unknown as Record<string, unknown>[],
      (db.records || []) as unknown as Record<string, unknown>[],
    ],
    'userStatusId'
  );
  for (const userStatus of userStatuses) {
    await prisma.userStatus.create({
      data: {
        id: userStatus.id,
        statusName: userStatus.statusName,
      },
    });
  }

  const donationStatuses = assignIds(
    (db.donationStatuses || []).map(ds => ({ ...ds })),
    [(db.donations || []) as unknown as Record<string, unknown>[]],
    'donationStatusId'
  );
  for (const donationStatus of donationStatuses) {
    await prisma.donationStatus.create({
      data: {
        id: donationStatus.id,
        statusName: donationStatus.statusName,
      },
    });
  }

  const eventCategories = assignIds(
    (db.eventCategories || []).map(ec => ({ ...ec })),
    [(db.events || []) as unknown as Record<string, unknown>[]],
    'eventCategoryId'
  );
  for (const eventCategory of eventCategories) {
    await prisma.eventCategory.create({
      data: {
        id: eventCategory.id,
        eventCategoryName: eventCategory.eventCategoryName,
      },
    });
  }

  const bulletinCategories = assignIds(
    (db.bulletinCategories || []).map(bc => ({ ...bc })),
    [(db.bulletins || []) as unknown as Record<string, unknown>[]],
    'bulletinCategoryId'
  );
  for (const bulletinCategory of bulletinCategories) {
    await prisma.bulletinCategory.create({
      data: {
        id: bulletinCategory.id,
        bulletinCategoryName: bulletinCategory.bulletinCategoryName,
      },
    });
  }

  const profileStatuses = assignIds(
    (db.profileStatuses || []).map(ps => ({ ...ps })),
    [(db.users || []) as unknown as Record<string, unknown>[]],
    'profileStatusId'
  );
  for (const profileStatus of profileStatuses) {
    await prisma.profileStatus.create({
      data: {
        id: profileStatus.id,
        statusName: profileStatus.statusName,
      },
    });
  }

  const rawNotificationTypes = db.notificationType || db.notificationTypes || [];
  const notificationTypes = assignIds(
    rawNotificationTypes.map(nt => ({ ...nt })),
    [(db.notifications || []) as unknown as Record<string, unknown>[]],
    'notificationTypeId'
  );
  for (const notificationType of notificationTypes) {
    await prisma.notificationType.create({
      data: {
        id: notificationType.id,
        notificationTypeName: notificationType.notificationTypeName,
      },
    });
  }

  const accomplishmentStatuses = assignIds(
    (db.accomplishmentStatuses || []).map(as => ({ ...as })),
    [(db.accomplishments || []) as unknown as Record<string, unknown>[]],
    'accomplishmentStatusId'
  );
  for (const accomplishmentStatus of accomplishmentStatuses) {
    await prisma.accomplishmentStatus.create({
      data: {
        id: accomplishmentStatus.id,
        statusName: accomplishmentStatus.statusName,
      },
    });
  }

  const accomplishmentCategories = assignIds(
    (db.accomplishmentCategories || []).map(ac => ({ ...ac })),
    [(db.accomplishments || []) as unknown as Record<string, unknown>[]],
    'accomplishmentCategoryId'
  );
  for (const accomplishmentCategory of accomplishmentCategories) {
    await prisma.accomplishmentCategory.create({
      data: {
        id: accomplishmentCategory.id,
        categoryName: accomplishmentCategory.categoryName,
      },
    });
  }

  // 2. Independent Tables
  const locations = assignIds(
    (db.locations || []).map(loc => ({ ...loc })),
    [(db.events || []) as unknown as Record<string, unknown>[]],
    'locationId'
  );
  for (const location of locations) {
    await prisma.location.create({
      data: {
        id: location.id,
        regionCode: location.regionCode,
        province: location.province,
        provinceCode: location.provinceCode,
        cityMunicipality: location.cityMunicipality,
        cityCode: location.cityCode,
        barangay: location.barangay,
        landmark: location.landmark,
        street: location.street,
        lat: location.lat,
        lng: location.lng,
      },
    });
  }

  const adminIdMap: Record<string, string> = {};
  for (const admin of db.admins || []) {
    const createdAdmin = await prisma.admin.create({
      data: {
        username: admin.username,
        passwordHash: admin.passwordHash,
        lastLogin: new Date(admin.lastLogin),
      },
    });
    adminIdMap[admin.username] = createdAdmin.id;
  }

  const achievements = assignIds(
    withCanonicalAchievements(db.achievements || []),
    [(db.userAchievements || []) as unknown as Record<string, unknown>[]],
    'achievementId'
  );
  for (const achievement of achievements) {
    await prisma.achievement.create({
      data: {
        id: achievement.id,
        achievementCategory: achievement.achievementCategory,
        achievementTier: achievement.achievementTier,
        achievementTitle: achievement.achievementTitle,
        achievementDescription: achievement.achievementDescription,
        achievementIcon: achievement.achievementIcon,
      },
    });
  }

  // 3. User & Associated
  for (const user of db.users || []) {
    const { userId, recordId, profileStatusId, userStatusId } = user;
    await prisma.user.create({
      data: {
        id: userId,
        userStatusId,
        profileStatusId,
        currentRecordId: recordId,
      },
    });
  }

  for (const profile of db.profiles || []) {
    const { birthday, ...rest } = profile;
    await prisma.profile.create({
      data: {
        userId: rest.userId,
        userName: rest.userName,
        gender: rest.gender,
        bio: rest.bio,
        email: rest.email,
        phone: rest.phone,
        location: rest.location,
        currentJob: rest.currentJob,
        company: rest.company,
        profileImage: rest.profileImage,
        degreeId: rest.degreeId,
        batch: rest.batch,
        birthday: birthday ? new Date(birthday) : null,
      },
    });
  }

  for (const userAuth of db.userAuths || []) {
    const { lastLogin, userId, email, passwordHash } = userAuth;
    await prisma.userAuth.create({
      data: {
        userId,
        email,
        passwordHash,
        lastLogin: new Date(lastLogin),
      },
    });
  }

  for (const userStatistic of db.userStatistics || []) {
    const { dateRegistered, userId, ...rest } = userStatistic;
    await prisma.userStatistic.create({
      data: {
        userId,
        userConnections: rest.userConnections ?? 0,
        eventsAttended: rest.eventsAttended ?? 0,
        eventsCreated: rest.eventsCreated ?? 0,
        bulletinsCreated: rest.bulletinsCreated ?? 0,
        commentsWritten: rest.commentsWritten ?? 0,
        achievements: rest.achievements ?? 0,
        donatedAmount: rest.donatedAmount ?? 0,
        dateRegistered: new Date(dateRegistered),
      },
    });
  }

  // 4. Content (Events, Bulletins)
  const events = assignIds(
    (db.events || []).map(e => ({ ...e })),
    [(db.userRsvps || []) as unknown as Record<string, unknown>[]],
    'eventId'
  );
  for (const event of events) {
    const { eventDate, reviewDate, adminId, ...rest } = event;
    await prisma.event.create({
      data: {
        id: rest.id,
        authorId: rest.authorId,
        eventStatusId: rest.eventStatusId,
        locationId: rest.locationId,
        eventCategoryId: rest.eventCategoryId,
        title: rest.title,
        description: rest.description,
        startTime: rest.startTime,
        endTime: rest.endTime,
        responses: rest.responses ?? 0,
        modality: rest.modality,
        eventImage: rest.eventImage,
        adminNotes: rest.adminNotes,
        adminId: adminId ? (adminIdMap[adminId] || adminId) : null,
        eventDate: new Date(eventDate),
        reviewDate: reviewDate ? new Date(reviewDate) : null,
      },
    });
  }

  const bulletins = assignIds(
    (db.bulletins || []).map(b => ({ ...b })),
    [
      (db.comments || []) as unknown as Record<string, unknown>[],
      (db.bulletinLikes || []) as unknown as Record<string, unknown>[],
    ],
    'bulletinId'
  );
  const defaultCategoryId = bulletinCategories[0]?.id;
  for (let i = 0; i < bulletins.length; i++) {
    const bulletin = bulletins[i];
    const { bulletinDate, reviewDate, userId, authorId, adminId, bulletinCategoryId, ...rest } = bulletin;
    const categoryId = bulletinCategoryId || bulletinCategories[i % bulletinCategories.length]?.id || defaultCategoryId;
    await prisma.bulletin.create({
      data: {
        id: rest.id,
        contentStatusId: rest.contentStatusId,
        title: rest.title,
        readTimeMinutes: rest.readTimeMinutes ?? 5,
        content: rest.content,
        bulletinImage: rest.bulletinImage,
        adminNotes: rest.adminNotes,
        adminId: adminId ? (adminIdMap[adminId] || adminId) : null,
        authorId: authorId || userId || '',
        bulletinCategoryId: categoryId,
        bulletinDate: new Date(bulletinDate),
        reviewDate: reviewDate ? new Date(reviewDate) : null,
      },
    });
  }

  // 5. Relations and Engagements
  const rawRecords = (db.records || []).map(r => ({
    ...r,
    id: r.id || r.recordId,
  }));
  const records = assignIds(
    rawRecords,
    [(db.users || []) as unknown as Record<string, unknown>[]],
    'recordId'
  );
  for (const record of records) {
    const { dateCreated, dateExpires, adminId, recordId: _recId, ...rest } = record;
    await prisma.record.create({
      data: {
        id: rest.id,
        userId: rest.userId,
        userStatusId: rest.userStatusId,
        description: rest.description,
        adminId: adminId ? (adminIdMap[adminId] || adminId) : null,
        dateCreated: new Date(dateCreated),
        dateExpires: dateExpires ? new Date(dateExpires) : null,
      },
    });
  }

  const comments = assignIds(
    (db.comments || []).map(c => ({ ...c })),
    [(db.commentLikes || []) as unknown as Record<string, unknown>[]],
    'commentId'
  );
  for (const comment of comments) {
    const { commentDate, ...rest } = comment;
    await prisma.comment.create({
      data: {
        id: rest.id,
        userId: rest.userId,
        bulletinId: rest.bulletinId,
        comment: rest.comment,
        likes: rest.likes ?? 0,
        commentDate: new Date(commentDate),
      },
    });
  }

  for (const donation of db.donations || []) {
    const { donationDate, ...rest } = donation;
    await prisma.donation.create({
      data: {
        id: rest.id,
        donationReference: rest.donationReference,
        userId: rest.userId,
        bankName: rest.bankName,
        donationStatusId: rest.donationStatusId,
        donationAmount: rest.donationAmount,
        donationAmountPhp: rest.donationAmountPhp,
        donationAnonymous: rest.donationAnonymous,
        donationEmail: rest.donationEmail,
        donationDate: new Date(donationDate),
      },
    });
  }

  for (const userRsvp of db.userRsvps || []) {
    await prisma.userRsvp.create({
      data: {
        id: userRsvp.id,
        userId: userRsvp.userId,
        eventId: userRsvp.eventId,
        isAttending: Boolean(userRsvp.isAttending),
        isValid: userRsvp.isValid !== undefined && userRsvp.isValid !== null ? Boolean(userRsvp.isValid) : null,
      },
    });
  }

  for (const userConnection of db.userConnections || []) {
    const { dateUpdated, ...rest } = userConnection;
    await prisma.userConnection.create({
      data: {
        id: rest.id,
        userId: rest.userId,
        friendId: rest.friendId,
        connectionStatusId: rest.connectionStatusId,
        dateUpdated: new Date(dateUpdated),
      },
    });
  }

  for (const userAchievement of db.userAchievements || []) {
    const { achievedDate, ...rest } = userAchievement;
    await prisma.userAchievement.create({
      data: {
        id: rest.id,
        userId: rest.userId,
        achievementId: rest.achievementId,
        achievementTier: rest.achievementTier,
        achievedDate: new Date(achievedDate),
      },
    });
  }

  for (const bulletinLike of db.bulletinLikes || []) {
    await prisma.bulletinLike.create({
      data: {
        id: bulletinLike.id,
        userId: bulletinLike.userId,
        bulletinId: bulletinLike.bulletinId,
        isLiked: Boolean(bulletinLike.isLiked),
      },
    });
  }

  for (const commentLike of db.commentLikes || []) {
    await prisma.commentLike.create({
      data: {
        id: commentLike.id,
        userId: commentLike.userId,
        commentId: commentLike.commentId,
        isLiked: Boolean(commentLike.isLiked),
      },
    });
  }

  for (const accomplishment of db.accomplishments || []) {
    const { submittedAt, reviewDate, adminId, ...rest } = accomplishment;
    await prisma.accomplishment.create({
      data: {
        ...(rest.id ? { id: rest.id } : {}),
        userId: rest.userId,
        accomplishmentStatusId: rest.accomplishmentStatusId,
        accomplishmentCategoryId: rest.accomplishmentCategoryId,
        submissionBatchId: rest.submissionBatchId,
        title: rest.title,
        details: rest.details ?? null,
        submittedAt: submittedAt ? new Date(submittedAt) : new Date(),
        reviewDate: reviewDate ? new Date(reviewDate) : null,
        adminId: adminId ? (adminIdMap[adminId] || adminId) : null,
        adminNotes: rest.adminNotes ?? null,
        contactPhone: rest.contactPhone ?? null,
        educationStatus: rest.educationStatus ?? null,
        educationStatusOther: rest.educationStatusOther ?? null,
        publicationConsent: rest.publicationConsent,
        isBoardExam: Boolean(rest.isBoardExam),
        examName: rest.examName ?? null,
        examYear: rest.examYear ?? null,
        boardRank: rest.boardRank ?? null,
        boardRating: rest.boardRating ?? null,
        attachmentPath: rest.attachmentPath ?? null,
        attachmentOriginalName: rest.attachmentOriginalName ?? null,
        attachmentMimeType: rest.attachmentMimeType ?? null,
        attachmentSize: rest.attachmentSize ?? null,
      },
    });
  }

  for (const hof of db.hallOfFame || []) {
    const { createdAt, reviewDate, adminId, ...rest } = hof;
    await prisma.hallOfFame.create({
      data: {
        ...(rest.id ? { id: rest.id } : {}),
        adminId: adminId ? (adminIdMap[adminId] || adminId) : null,
        adminNotes: rest.adminNotes ?? null,
        accomplishmentId: rest.accomplishmentId ?? null,
        contentStatusId: rest.contentStatusId,
        degreeId: rest.degreeId ?? null,
        createdAt: createdAt ? new Date(createdAt) : new Date(),
        reviewDate: reviewDate ? new Date(reviewDate) : null,
        title: rest.title,
        readTimeMinutes: rest.readTimeMinutes ?? 3,
        content: rest.content,
        bannerImage: rest.bannerImage ?? null,
      },
    });
  }

  console.log('Database Seeding Completed!');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
