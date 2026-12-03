import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { Calendar, Award, Heart, Loader2, Mail, Phone, MapPin, Briefcase, MessageSquare, FileText, User, NonBinary, Mars, Venus, Trophy } from 'lucide-react';
import { ProfileHeader } from '@components/user/ProfileHeader';
import { api, AchievementIconMap, useProfileRoute, type ProfileData, type UserStatisticsData, type User as UserEntity, type UserConnectionData, type UserAchievementData, type BulletinData, type BulletinCommentData, type EventData, type RSVPData, type HallOfFameData } from '@/app/views/api';
import { useAuth } from '@/app/views/auth';
import { formatCurrency, formatDate, getDegreeBadgeClass } from '@/app/views/formatters';
import { NotFound } from '@pages/NotFound';
import { LazyImage } from '@components/user/LazyImage';
import { UserDonations } from '@components/user/UserDonations';
import { UserAccomplishments } from '@components/user/UserAccomplishments';

interface ProfileProps {
    isAdminPreview?: boolean;
}

export function Profile({ isAdminPreview: isAdminPreviewProp = false }: ProfileProps = {}) {
    const navigate = useNavigate();
    const location = useLocation();
    const { profileId, isOwner } = useProfileRoute();
    const { session } = useAuth();
    const currentUserId = session?.userId;
    const isAdminPreview =
        isAdminPreviewProp ||
        /^\/admin\/preview\/(user|profile)(\/|$)/i.test(location.pathname);
    const effectiveIsOwner = !isAdminPreview && isOwner;

    const [loading, setLoading] = useState(true);
    const [profile, setProfile] = useState<ProfileData | null>(null);
    const [userRecord, setUserRecord] = useState<UserEntity | null>(null);
    const [statsData, setStatsData] = useState<UserStatisticsData | null>(null);
    const [activeTab, setActiveTab] = useState(location.state?.activeTab || 'overview');

    const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
    const [connections, setConnections] = useState<ProfileData[]>([]);
    const [connection, setConnection] = useState<UserConnectionData | null>(null);
    const [achievements, setAchievements] = useState<UserAchievementData[]>([]);
    const [bulletins, setBulletins] = useState<BulletinData[]>([]);
    const [comments, setComments] = useState<(BulletinCommentData & { bulletin?: { title?: string } })[]>([]);
    const [events, setEvents] = useState<EventData[]>([]);
    const [hallOfFameEntries, setHallOfFameEntries] = useState<HallOfFameData[]>([]);
    const [tabPage, setTabPage] = useState(1);
    const [tabHasMore, setTabHasMore] = useState(true);
    const [tabLoadingMore, setTabLoadingMore] = useState(false);

    useEffect(() => {
        if (!effectiveIsOwner && (activeTab === 'donations' || activeTab === 'accomplishments')) {
            setActiveTab('overview');
        }
    }, [effectiveIsOwner, activeTab]);

    useEffect(() => {
        setTabPage(1);
        setTabHasMore(true);
        if (activeTab === 'bulletins') setBulletins([]);
        else if (activeTab === 'comments') setComments([]);
        else if (activeTab === 'events') setEvents([]);
        else if (activeTab === 'hall-of-fame') setHallOfFameEntries([]);
        else if (activeTab === 'overview') {
            setBulletins([]);
            setComments([]);
            setEvents([]);
            setHallOfFameEntries([]);
        }
    }, [activeTab, profileId]);

    useEffect(() => {
        const fetchProfileData = async () => {
            try {
                setLoading(true);
                const [profileRes, userRes, statsRes, connRes, achUserRes, relRes, pendingRes] = await Promise.all([
                    api.get('/profiles', { params: { 'userId': profileId, } }),
                    api.get('/users', { params: { 'userId': profileId } }),
                    api.get('/userStatistics', { params: { 'userId': profileId } }).catch(() => ({ data: [] })),
                    api.get(`/userConnections`, { params: { 'userId': profileId, _page: 1, _per_page: 6, 'status.connectionName': 'Accepted' } }).catch(() => ({ data: { data: [] } })),
                    api.get(`/userAchievements`, { params: { 'userId': profileId, } }).catch(() => ({ data: [] })),
                    !isAdminPreview && !effectiveIsOwner && currentUserId ? api.get(`/userConnections`, { params: { 'userId': currentUserId, 'friendId': profileId } }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
                    effectiveIsOwner ? api.get(`/userConnections`, { params: { 'userId': profileId, 'status.connectionName': 'Requested' } }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
                ]);

                const pData = Array.isArray(profileRes.data) ? profileRes.data : (profileRes.data?.data || []);
                const uData = Array.isArray(userRes.data) ? userRes.data : (userRes.data?.data || []);
                const sData = Array.isArray(statsRes.data) ? statsRes.data : (statsRes.data?.data || []);

                setProfile(pData[0] || null);
                setUserRecord(uData[0] || null);
                setStatsData(sData[0] || null);

                const rData = Array.isArray(relRes.data) ? relRes.data : (relRes.data?.data || []);
                if (rData && rData.length > 0) {
                    setConnection(rData[0]);
                } else {
                    setConnection(null);
                }

                const pendData = Array.isArray(pendingRes.data) ? pendingRes.data : (pendingRes.data?.data || []);
                if (pendData) {
                    setPendingRequestsCount(pendData.length);
                }

                const conns = Array.isArray(connRes.data) ? connRes.data : (connRes.data?.data || []);
                if (conns.length > 0) {
                    const friendIds = conns.map((c: { friendId: string }) => c.friendId).join(',');
                    const friendsRes = await api.get(`/profiles`, { params: { 'userId:in': friendIds } }).catch(() => ({ data: [] }));
                    const fData = Array.isArray(friendsRes.data) ? friendsRes.data : (friendsRes.data?.data || []);
                    setConnections(fData);
                } else {
                    setConnections([]);
                }

                const userAchs = Array.isArray(achUserRes.data) ? achUserRes.data : (achUserRes.data?.data || []);
                const highestTierAchs = new Map<number, UserAchievementData>();
                userAchs.forEach((ach: UserAchievementData) => {
                    if (ach.achievement) {
                        const cat = ach.achievement.achievementCategory;
                        const tier = ach.achievement.achievementTier;
                        const existing = highestTierAchs.get(cat);
                            if (!existing || tier > (existing.achievement?.achievementTier || 0)) {
                                highestTierAchs.set(cat, ach);
                            }
                        }
                    });
                setAchievements(Array.from(highestTierAchs.values()));

            } catch (err) {
                console.error("Failed to load profile", err);
                setProfile(null);
                setUserRecord(null);
                setStatsData(null);
                setConnection(null);
                setConnections([]);
                setAchievements([]);
                setPendingRequestsCount(0);
            } finally {
                setLoading(false);
            }
        };

        fetchProfileData();
    }, [profileId, effectiveIsOwner, currentUserId, isAdminPreview]);

    useEffect(() => {
        const fetchTabContent = async () => {
            setTabLoadingMore(true);
            let currentHasMore = false;
            const promises = [];

            if (activeTab === 'overview' || activeTab === 'bulletins') {
                const validStatuses = ['Approved', 'Concluded'].join(',');
                // const validStatuses = (isOwner ? ['Approved', 'Concluded', 'Pending', 'Flagged', 'Rejected'] : ['Approved', 'Concluded']).join(',');
                promises.push(
                    api.get('/bulletins', { params: { 'authorId': profileId, 'status.statusName:in': validStatuses, '_sort': '-bulletinDate', '_include': 'none', _page: tabPage, _per_page: 10 } })
                        .catch(() => ({ data: [] }))
                        .then(res => {
                            const data = Array.isArray(res.data) ? res.data : (res.data?.data || []);
                            if (tabPage === 1) setBulletins(data);
                            else setBulletins(prev => [...prev, ...data]);
                            if (data.length === 10) currentHasMore = true;
                        })
                );
            }
            if (activeTab === 'overview' || activeTab === 'comments') {
                promises.push(
                    api.get('/comments', { params: { 'userId': profileId, '_sort': '-commentDate', _include: 'none', _page: tabPage, _per_page: 10 } })
                        .catch(() => ({ data: [] }))
                        .then(res => {
                            const data = Array.isArray(res.data) ? res.data : (res.data?.data || []);
                            if (tabPage === 1) setComments(data);
                            else setComments(prev => [...prev, ...data]);
                            if (data.length === 10) currentHasMore = true;
                        })
                );
            }
            if (activeTab === 'overview' || activeTab === 'events') {
                const queryParams: Record<string, unknown> = { 'userId': profileId, _page: tabPage, _per_page: 10 };
                if (activeTab === 'overview') {
                    queryParams.isAttending = true;
                } else {
                    queryParams._where = JSON.stringify({ or: [{ isAttending: true }, { isValid: true }] });
                }

                promises.push(
                    api.get('/userRsvps', { params: queryParams }).catch(() => ({ data: [] })).then(async rsvpRes => {
                        const rsvps = Array.isArray(rsvpRes.data) ? rsvpRes.data : (rsvpRes.data?.data || []);
                        if (rsvps.length > 0) {
                            const eventIds = rsvps.map((r: RSVPData) => r.eventId).join(',');
                            const nowIso = new Date().toISOString();
                            const eventParams: Record<string, unknown> = {
                                'id:in': eventIds,
                                'status.statusName:in': activeTab === 'overview' ? 'Approved' : 'Approved,Concluded',
                                '_sort': '-eventDate',
                                '_include': 'location,status'
                            };
                            if (activeTab === 'overview') {
                                eventParams['eventDate:gt'] = nowIso;
                            }
                            const eventRes = await api.get('/events', {
                                params: eventParams
                            }).catch(() => ({ data: [] }));
                            const rawEvents = Array.isArray(eventRes.data) ? eventRes.data : (eventRes.data?.data || []);
                            const nowMs = Date.now();
                            const data = activeTab === 'overview'
                                ? rawEvents.filter((e: EventData) =>
                                    new Date(e.eventDate).getTime() > nowMs &&
                                    e.eventStatus?.statusName !== 'Concluded'
                                )
                                : rawEvents;
                            if (tabPage === 1) setEvents(data);
                            else setEvents(prev => {
                                // Filter out duplicates just in case
                                const newIds = new Set(data.map((d: EventData) => d.id));
                                const uniquePrev = prev.filter(p => !newIds.has(p.id));
                                return [...uniquePrev, ...data];
                            });
                            if (rsvps.length === 10) currentHasMore = true;
                        } else {
                            if (tabPage === 1) setEvents([]);
                        }
                    })
                );
            }
            if (activeTab === 'overview' || activeTab === 'hall-of-fame') {
                promises.push(
                    api.get(`/users/${profileId}/hall-of-fame`, {
                        params: {
                            _page: tabPage,
                            _per_page: 10,
                            ...(isAdminPreview ? { preview: 'true' } : {}),
                        },
                    })
                        .catch(() => ({ data: [] }))
                        .then(res => {
                            const data = Array.isArray(res.data) ? res.data : (res.data?.data || []);
                            if (tabPage === 1) setHallOfFameEntries(data);
                            else setHallOfFameEntries(prev => {
                                const newIds = new Set(data.map((d: HallOfFameData) => d.id));
                                const uniquePrev = prev.filter(p => !newIds.has(p.id));
                                return [...uniquePrev, ...data];
                            });
                            if (data.length === 10) currentHasMore = true;
                        })
                );
            }

            await Promise.all(promises);
            setTabHasMore(currentHasMore);
            setTabLoadingMore(false);
        };
        if (activeTab === 'donations' || activeTab === 'accomplishments') {
            setTabHasMore(false);
            setTabLoadingMore(false);
            return;
        }
        fetchTabContent();
    }, [profileId, activeTab, tabPage, isAdminPreview]);

    const tabObserverTarget = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const observer = new IntersectionObserver(
            entries => {
                if (entries[0].isIntersecting && tabHasMore && !tabLoadingMore) {
                    setTabPage(p => p + 1);
                }
            },
            { threshold: 1.0 }
        );

        if (tabObserverTarget.current) {
            observer.observe(tabObserverTarget.current);
        }

        return () => {
            if (tabObserverTarget.current) {
                observer.unobserve(tabObserverTarget.current);
            }
        };
    }, [tabHasMore, tabLoadingMore]);

    if (loading) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center">
                <Loader2 className="w-12 h-12 text-brand-primary animate-spin" />
            </div>
        );
    }

    if (!profile || !userRecord) {
        return <NotFound />;
    }

    if ((userRecord.userStatus?.statusName === 'Banned' || userRecord.userStatus?.statusName === 'Deactivated') && !isAdminPreview) {
        return <NotFound />;
    }

    const bulletinLink = (bulletinId: string) =>
        isAdminPreview ? `/admin/preview/bulletin/${bulletinId}` : `/bulletin/${bulletinId}`;
    const eventLink = (eventId: string) =>
        isAdminPreview ? `/admin/preview/event/${eventId}` : `/events/${eventId}`;
    const hallOfFameLink = (hofId: string) =>
        isAdminPreview ? `/admin/preview/hall-of-fame/${hofId}` : `/hall-of-fame/${hofId}`;

    const overviewContent = [
        ...bulletins.map(b => ({ ...b, type: 'bulletin', sortDate: b.bulletinDate })),
        ...comments.map(c => ({ ...c, type: 'comment', sortDate: c.commentDate })),
        ...(activeTab === 'overview' ? events.map(e => ({ ...e, type: 'event', sortDate: e.eventDate })) : []),
        ...(activeTab === 'overview' ? hallOfFameEntries.map(h => ({ ...h, type: 'hall-of-fame', sortDate: h.createdAt })) : [])
    ].sort((a, b) => new Date(b.sortDate).getTime() - new Date(a.sortDate).getTime());

    const renderHallOfFame = (entry: HallOfFameData) => {
        const degreeLabel = entry.degree?.degreeAbbr || 'SEA';
        return (
            <div key={`hof-${entry.id}`} className="bg-white p-4 rounded-lg shadow-sm border border-amber-100 mb-4 last:mb-0 hover:shadow-md transition-shadow">
                <Link to={hallOfFameLink(entry.id)}>
                    <div className="flex items-center justify-between gap-2 text-sm text-gray-500 mb-3 flex-wrap">
                        <div className="flex items-center gap-2">
                            <Trophy className="w-4 h-4 text-brand-primary shrink-0" />
                            <span>Featured in Hall of Fame • {formatDate(entry.createdAt, 'short')}</span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-md border text-xs font-semibold ${getDegreeBadgeClass(degreeLabel)}`}>
                            {degreeLabel}
                        </span>
                    </div>
                    {entry.bannerImage && (
                        <div className="w-full h-48 mb-3 rounded-md overflow-hidden bg-gray-100">
                            <LazyImage
                                src={entry.bannerImage}
                                alt={entry.title}
                                className="w-full h-full object-cover"
                            />
                        </div>
                    )}
                    <h4 className="font-bold text-lg text-brand-primary">{entry.title}</h4>
                    <p className="text-gray-700 text-sm line-clamp-2 mt-1">{entry.content}</p>
                    <p className="text-sm text-brand-accent font-medium mt-2 inline-block">Read feature</p>
                </Link>
            </div>
        );
    };

    const renderBulletin = (b: BulletinData) => (
        <div key={`bulletin-${b.id}`} className="bg-white p-4 rounded-lg shadow-sm border border-gray-100 mb-4 last:mb-0 hover:shadow-md transition-shadow">
            <Link to={bulletinLink(b.id)}>
                <div className="flex items-center gap-2 text-sm text-gray-500 mb-3">
                    <FileText className="w-4 h-4" />
                    <span>Posted a bulletin • {formatDate(b.bulletinDate, 'short')}</span>
                </div>
                {b.bulletinImage && (
                    <div className="w-full h-48 mb-3 rounded-md overflow-hidden bg-gray-100">
                        <LazyImage
                            src={b.bulletinImage}
                            alt={b.title}
                            className="w-full h-full object-cover"
                        />
                    </div>
                )}
                <h4 className="font-bold text-lg text-brand-primary">{b.title}</h4>
                <p className="text-gray-700 text-sm line-clamp-2 mt-1">{b.content}</p>
                <p className="text-sm text-brand-accent font-medium mt-2 inline-block">Read more</p>
            </Link>
        </div>
    );

    const renderEventOverview = (event: EventData) => (
        <div key={`event-ov-${event.id}`} className="bg-white p-4 rounded-lg shadow-sm border border-gray-100 mb-4 last:mb-0 hover:shadow-md transition-shadow">
            <Link to={eventLink(event.id)}>
                <div className="flex items-center gap-2 text-sm text-gray-500 mb-3">
                    <Calendar className="w-4 h-4" />
                    <span>Confirmed attendance to an event • {formatDate(event.eventDate, 'short')}</span>
                </div>
                {event.eventImage && (
                    <div className="w-full h-48 mb-3 rounded-md overflow-hidden bg-gray-100">
                        <LazyImage
                            src={event.eventImage}
                            alt={event.title}
                            className="w-full h-full object-cover"
                        />
                    </div>
                )}
                <h4 className="font-bold text-lg text-brand-primary">{event.title}</h4>
                <div className="space-y-1 text-xs text-gray-600 mt-2">
                    <div className="flex items-center gap-2">
                        <MapPin className="w-3 h-3 text-brand-primary shrink-0" />
                        <span className="truncate">{event.location?.landmark || event.modality}</span>
                    </div>
                </div>
            </Link>
        </div>
    );

    const renderComment = (c: BulletinCommentData & { bulletin?: { title?: string } }) => (
        <div key={`comment-${c.id}`} className="bg-white p-4 rounded-lg shadow-sm border border-gray-100 mb-4 last:mb-0 hover:shadow-md transition-shadow">
            <Link to={bulletinLink(c.bulletinId)}>
                <div className="flex items-center gap-2 text-sm text-gray-500 mb-2">
                    <MessageSquare className="w-4 h-4" />
                    <span>Commented on {c.bulletin?.title ? `"${c.bulletin.title}"` : 'a bulletin'} • {formatDate(c.commentDate, 'short')}</span>
                </div>
                <p className="text-gray-800 text-sm">&quot;{c.comment}&quot;</p>
                <p className="text-sm text-brand-accent font-medium mt-2 inline-block">View Bulletin</p>
            </Link >
        </div >
    );

    const renderEvent = (event: EventData) => {
        const isUpcoming = !(event.eventStatus?.statusName === 'Concluded');
        return (
            <Link
                key={event.id}
                to={eventLink(event.id)}
                className="group bg-white border rounded-xl overflow-hidden hover:shadow-lg transition-all duration-300 flex flex-col h-full"
            >
                <div className="relative h-32 w-full overflow-hidden bg-gray-100">
                    <LazyImage
                        src={event.eventImage}
                        alt={event.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                    {isUpcoming ? (
                        <div className="absolute top-2 right-2 bg-brand-primary text-white text-xs font-bold px-2 py-1 rounded-full shadow-md">
                            Upcoming
                        </div>
                    ) : (
                        <div className="absolute top-2 right-2 bg-gray-500 text-white text-xs font-bold px-2 py-1 rounded-full shadow-md">
                            Concluded
                        </div>
                    )}
                </div>
                <div className="p-4 flex flex-col flex-1">
                    <h3 className="font-bold text-base mb-2 text-gray-900 group-hover:text-brand-primary transition-colors line-clamp-1">
                        {event.title}
                    </h3>
                    <div className="space-y-1 text-xs text-gray-600 mt-auto">
                        <div className="flex items-center gap-2">
                            <Calendar className="w-3 h-3 text-brand-primary shrink-0" />
                            <span>{formatDate(event.eventDate, 'short')}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <MapPin className="w-3 h-3 text-brand-primary shrink-0" />
                            <span className="truncate">{event.location?.landmark || event.modality}</span>
                        </div>
                    </div>
                </div>
            </Link>
        );
    };

    const isValidString = (val: unknown) => Boolean(val && String(val).trim() !== '' && String(val).trim() !== 'null' && String(val).trim() !== 'undefined');

    const aboutConfig = [
        {
            icon: Briefcase,
            content: isValidString(profile.currentJob) || isValidString(profile.company) ? (
                <>
                    {isValidString(profile.currentJob) ? profile.currentJob : ''}
                    {isValidString(profile.currentJob) && isValidString(profile.company) ? " at " : ""}
                    {isValidString(profile.company) ? profile.company : ''}
                </>
            ) : null
        },
        {
            icon: Mail,
            content: (
                isValidString(profile.email) ? <a
                    href={`mailto:${profile.email}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="truncate hover:underline hover:text-brand-primary-hover cursor-pointer"
                >
                    {profile.email}
                </a> : null
            ),
        },
        {
            icon: Phone,
            content: isValidString(profile.phone) ? profile.phone : null,
        },
        {
            icon: MapPin,
            content: isValidString(profile.location) ? profile.location : null,
        },
        {
            icon: Calendar,
            content: isValidString(profile.birthday) ? `Born ${formatDate(profile.birthday, 'long')}` : null
        },
        {
            icon: profile.gender === 'Male' ? Mars : profile.gender === 'Female' ? Venus : NonBinary,
            content: isValidString(profile.gender) ? profile.gender : null,
        }
    ];
    const aboutIsEmpty = !aboutConfig.some(field => field.content !== null);

    let visibility = 'hidden';
    let tabVisibility = false;
    const profStatus = userRecord?.profileStatus?.statusName || 'hidden';
    const isConnected = connection?.status?.connectionName === 'Accepted';

    if (isAdminPreview) {
        visibility = 'full';
        tabVisibility = true;
    } else if (connection?.status?.connectionName === 'Blocked') {
        visibility = 'hidden';
        tabVisibility = false;
    } else if (effectiveIsOwner || profStatus === 'Public' || (profStatus === 'Connections Only' && isConnected)) {
        visibility = 'full';
        tabVisibility = true;
    } else if (profStatus === 'Connections Only' && !isConnected) {
        visibility = 'left-only';
        tabVisibility = false;
    }
    return (
        <div className="min-h-screen bg-gray-50">
            <div className="max-w-6xl mx-auto px-4 md:px-8 py-12">
                <ProfileHeader
                    name={profile.userName}
                    degree={profile.degree ? `${profile.degree.degreeName} (${profile.degree.degreeAbbr})` : ''}
                    graduationYear={profile.batch?.toString() || ''}
                    profileImage={profile.profileImage}
                    bio={profile.bio}
                    isProfilePage={true}
                    isAdminPreview={isAdminPreview}
                    showTab={tabVisibility}
                    onEdit={effectiveIsOwner ? () => navigate('/profile/edit') : undefined}
                    activeTab={activeTab}
                    onTabChange={setActiveTab}
                    // statsData={statsData}
                    isOwner={effectiveIsOwner}
                    connectionStatus={isAdminPreview ? null : connection?.status?.connectionName}
                    pendingRequestsCount={effectiveIsOwner ? pendingRequestsCount : 0}
                    onConnectionUpdate={(newStatusName, newCount) => {
                        setConnection(newStatusName !== null ? { id: '', userId: '', friendId: '', connectionStatusId: '', dateUpdated: '', status: { id: '', connectionName: newStatusName } } : null);
                        if (newCount !== undefined) {
                            setStatsData(prev => prev ? { ...prev, userConnections: newCount } : prev);
                        }
                    }}
                />

                {visibility === 'hidden' ? (
                    <div className="bg-white p-12 text-center rounded-lg border border-gray-100 shadow-sm">
                        <User className="w-16 h-16 mx-auto text-gray-300 mb-4" />
                        <h2 className="text-xl font-bold text-gray-800 mb-2">Profile Unavailable</h2>
                        <p className="text-gray-500">This profile is private or unavailable to you.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
                        <div className="md:col-span-1 static md:sticky top-24 space-y-4">
                            {!aboutIsEmpty && <>
                                <div className="bg-white rounded-lg shadow-sm p-4 sm:p-5 border border-gray-100">
                                    <h3 className="font-bold text-lg mb-4 text-gray-900">About</h3>
                                    <div className="space-y-3 text-sm text-gray-600">
                                        {aboutConfig.map(({ icon: Icon, content }, i) => {
                                            if (content === null) return null;
                                            return (
                                                <div key={i} className="flex items-start gap-3 min-w-0">
                                                    <Icon className="w-4 h-4 text-gray-900 shrink-0 mt-0.5" />
                                                    <span className="min-w-0 break-words">{content}</span>
                                                </div>
                                            )
                                        })}
                                    </div>
                                </div>
                            </>}


                            <div className="bg-white rounded-lg shadow-sm p-5 border border-gray-100">
                                <div className="flex justify-between items-end mb-4">
                                    <div>
                                        <h3 className="font-bold text-lg text-gray-900">Connections</h3>
                                        <p className="text-xs text-gray-500">{statsData?.userConnections ?? 0} friends</p>
                                    </div>
                                    {!isAdminPreview && (
                                        <Link to={`/profile/connections${effectiveIsOwner ? '' : `/${profileId}`}`} className="text-sm text-brand-primary hover:underline">See all</Link>
                                    )}
                                </div>
                                <div className="grid grid-cols-3 gap-2">
                                    {connections.map(c => (
                                        <Link key={c.userId} to={isAdminPreview ? `/admin/preview/user/${c.userId}` : `/profile/${c.userId}`} className="group relative aspect-square overflow-hidden rounded-md">
                                            <img src={c.profileImage} alt={c.userName} className="w-full h-full object-cover transition-transform group-hover:scale-110" />
                                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-1">
                                                <span className="text-white text-[10px] font-medium truncate w-full leading-tight">{c.userName}</span>
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                                {connections.length === 0 && <p className="text-sm text-gray-500">No connections yet.</p>}
                            </div>

                            <div className="bg-white rounded-lg shadow-sm p-5 border border-gray-100">
                                <div className="flex justify-between items-end mb-4">
                                    <h3 className="font-bold text-lg text-gray-900">Achievements</h3>
                                    {!isAdminPreview && (
                                        <Link to={`/profile/achievements${effectiveIsOwner ? '' : `/${profileId}`}`} className="text-sm text-brand-primary hover:underline">See all</Link>
                                    )}
                                </div>
                                <div className="grid grid-cols-4 gap-3">
                                    {achievements.map((ach, i) => {
                                        if (!ach.achievement) return null;
                                        const Icon = AchievementIconMap[ach.achievement.achievementIcon] || Award;
                                        return (
                                            <div key={i} className="flex justify-center" title={ach.achievement.achievementTitle}>
                                                <div className="w-10 h-10 rounded-full bg-brand-primary/10 text-brand-primary  hover:bg-brand-primary/20 flex items-center justify-center border border-brand-primary/20">
                                                    <Icon className="w-5 h-5" />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                {achievements.length === 0 && <p className="text-sm text-gray-500">No achievements yet.</p>}
                            </div>

                            {(statsData?.donatedAmount ?? 0) > 0 && (
                                <div className="relative overflow-hidden grid grid-cols-4 items-center gap-4 bg-gradient-to-br from-white to-gray-50/50 dark:from-slate-800 dark:to-slate-900 rounded-2xl p-6 shadow-sm border border-white dark:border-slate-700 transition-all hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)]">
                                    {/* Subtle decorative background element */}
                                    <div className="absolute -top-6 -right-6 w-16 h-16 bg-brand-primary/5 rounded-full blur-3xl" />
                                    <div className="col-span-3 text-left">
                                        <p className="font-bold text-lg text-gray-900">
                                            Total Contribution
                                        </p>
                                        <h3 className="text-2xl font-semibold tracking-tight text-brand-accent">
                                            {formatCurrency(statsData?.donatedAmount ?? 0)}
                                        </h3>
                                    </div>
                                    <div className="col-span-1 flex items-center justify-center">
                                        <div className="p-3 rounded-xl bg-brand-primary/10 text-brand-primary ring-1 ring-brand-primary/20">
                                            <Heart className="w-6 h-6" strokeWidth={1.5} />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="md:col-span-2 space-y-4">
                            {visibility === 'left-only' ? (
                                <div className="bg-white p-12 text-center rounded-lg border border-gray-100 shadow-sm h-full flex flex-col justify-center items-center">
                                    <FileText className="w-12 h-12 text-gray-300 mb-4" />
                                    <h3 className="text-lg font-bold text-gray-800 mb-2">Private Feed</h3>
                                    <p className="text-gray-500">Connect with {profile.userName} to view their activity and posts.</p>
                                </div>
                            ) : (
                                <>
                                    {activeTab === 'overview' && (
                                        <div className="space-y-0">
                                            {overviewContent.length === 0 && (
                                                <div className="bg-white p-8 text-center rounded-lg border border-gray-100 text-gray-500">No recent activity to show.</div>
                                            )}
                                            {overviewContent.map(item => {
                                                if (item.type === 'bulletin') return renderBulletin(item as unknown as BulletinData);
                                                if (item.type === 'comment') return renderComment(item as unknown as (BulletinCommentData & { bulletin?: { title?: string } }));
                                                if (item.type === 'event') return renderEventOverview(item as unknown as EventData);
                                                if (item.type === 'hall-of-fame') return renderHallOfFame(item as unknown as HallOfFameData);
                                                return null;
                                            })}
                                        </div>
                                    )}
                                    {activeTab === 'bulletins' && (
                                        <div className="space-y-0">
                                            {bulletins.length === 0 && (
                                                <div className="bg-white p-8 text-center rounded-lg border border-gray-100 text-gray-500">No bulletins posted yet.</div>
                                            )}
                                            {bulletins.map(renderBulletin)}
                                        </div>
                                    )}
                                    {activeTab === 'comments' && (
                                        <div className="space-y-0">
                                            {comments.length === 0 && (
                                                <div className="bg-white p-8 text-center rounded-lg border border-gray-100 text-gray-500">No comments written yet.</div>
                                            )}
                                            {comments.map(renderComment)}
                                        </div>
                                    )}
                                    {activeTab === 'events' && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            {events.length === 0 && (
                                                <div className="col-span-full bg-white p-8 text-center rounded-lg border border-gray-100 text-gray-500">No events attended yet.</div>
                                            )}
                                            {events.map(renderEvent)}
                                        </div>
                                    )}
                                    {activeTab === 'hall-of-fame' && (
                                        <div className="space-y-0">
                                            {hallOfFameEntries.length === 0 && (
                                                <div className="bg-white p-8 text-center rounded-lg border border-gray-100 text-gray-500">
                                                    <Trophy className="w-8 h-8 text-gray-300 mx-auto mb-3" />
                                                    <p>No Hall of Fame features yet.</p>
                                                </div>
                                            )}
                                            {hallOfFameEntries.map(renderHallOfFame)}
                                        </div>
                                    )}
                                    {activeTab === 'accomplishments' && effectiveIsOwner && (
                                        <UserAccomplishments />
                                    )}
                                    {activeTab === 'donations' && effectiveIsOwner && (
                                        <UserDonations
                                            userId={profileId}
                                            onStatsUpdate={(newAmount) => {
                                                setStatsData(prev => prev ? { ...prev, donatedAmount: newAmount } : prev);
                                            }}
                                        />
                                    )}
                                    {activeTab !== 'donations' && activeTab !== 'accomplishments' && (
                                        <div ref={tabObserverTarget} className="py-4 mt-4 w-full flex justify-center">
                                            {tabLoadingMore && <Loader2 className="w-6 h-6 animate-spin text-brand-primary" />}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}