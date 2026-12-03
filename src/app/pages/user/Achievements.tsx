import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ProfileHeader } from '@components/user/ProfileHeader';
import { api, AchievementIconMap, useProfileRoute, unwrapListResponse, type ProfileData, type UserStatisticsData, type UserAchievementData } from '@/app/views/api';
import { NotFound } from '@pages/NotFound';
import { Trophy, Loader2 } from 'lucide-react';
import { formatDate } from '@/app/views/formatters';

export function Achievements() {
    const navigate = useNavigate();
    const { profileId, isOwner } = useProfileRoute();

    const [loading, setLoading] = useState(true);
    const [profile, setProfile] = useState<ProfileData | null>(null);
    const [statsData, setStatsData] = useState<UserStatisticsData | null>(null);
    const [achievements, setAchievements] = useState<UserAchievementData[]>([]);

    useEffect(() => {
        const fetchAchievementsData = async () => {
            try {
                setLoading(true);
                const [profileRes, statsRes, achUserRes] = await Promise.all([
                    api.get("/profiles", { params: { "userId": profileId } }),
                    api.get("/userStatistics", { params: { "userId": profileId } }),
                    api.get("/userAchievements", { params: { "userId": profileId } })
                ]);

                const profile = unwrapListResponse<ProfileData>(profileRes).items[0] || null;
                setProfile(profile);
                setStatsData(unwrapListResponse<UserStatisticsData>(statsRes).items[0] || null);
                const userAchs = unwrapListResponse<UserAchievementData>(achUserRes).items;
                setAchievements(userAchs);
            } catch (err) {
                console.error("Failed to load achievements", err);
            } finally {
                setLoading(false);
            }
        };

        fetchAchievementsData();
    }, [profileId]);

    if (loading) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center">
                <Loader2 className="w-12 h-12 text-brand-primary animate-spin" />
            </div>
        );
    }

    if (!profile || !statsData) {
        return <NotFound />;
    }

    const handleTabChange = (tab: string) => {
        navigate(`/profile${isOwner ? '' : `/${profileId}`}`, { state: { activeTab: tab } });
    };

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="max-w-6xl mx-auto px-4 md:px-8 py-12">
                <ProfileHeader
                    name={profile.userName}
                    degree={profile.degree ? `${profile.degree.degreeName} (${profile.degree.degreeAbbr})` : ''}
                    graduationYear={profile.batch?.toString() || ''}
                    profileImage={profile.profileImage}
                    bio="Alumni of University of San Jose - Recoletos."
                    isProfilePage={false}
                    onEdit={isOwner ? () => navigate('/profile/edit') : undefined}
                    activeTab="achievements"
                    onTabChange={handleTabChange}
                    statsData={statsData || undefined}
                />

                <div className="bg-white rounded-lg shadow-md p-6 md:p-8">
                    <h2 className="text-2xl font-bold mb-6 text-gray-900 border-b pb-4">Achievements Showcase</h2>

                    {achievements.length === 0 ? (
                        <div className="text-center py-12">
                            <Trophy className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                            <h3 className="text-lg font-medium text-gray-900 mb-2">No achievements yet</h3>
                            <p className="text-gray-500">Engage more with the platform to earn badges!</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {Object.values(achievements.reduce<Record<number, UserAchievementData>>((acc, achv) => {
                                const cat = achv.achievement?.achievementCategory;
                                if (cat !== undefined) {
                                    if (!acc[cat] || acc[cat].achievementTier < achv.achievementTier) {
                                        acc[cat] = achv;
                                    }
                                }
                                return acc;
                            }, {})).sort((a, b) => new Date(b.achievedDate).getTime() - new Date(a.achievedDate).getTime()).map((achv, i) => {
                                const achievement = achv.achievement;
                                if (!achievement) return null;
                                const Icon = AchievementIconMap[achievement.achievementIcon] || Trophy;

                                return (
                                    <div
                                        key={i}
                                        className="group bg-gradient-to-br from-white to-gray-50 dark:from-slate-800 dark:to-slate-900 border border-gray-100 rounded-xl p-6 hover:shadow-md transition-shadow duration-300 flex items-center gap-6"
                                    >
                                        <div className="w-16 h-16 rounded-full bg-brand-primary/10 flex items-center justify-center shrink-0 group-hover:bg-brand-primary/20 transition-colors">
                                            <Icon className="w-8 h-8 text-brand-primary" />
                                        </div>
                                        <div className="flex flex-col flex-1">
                                            <h3 className="font-bold text-lg text-gray-900 group-hover:text-brand-primary transition-colors">
                                                {achievement.achievementTitle}
                                            </h3>
                                            <p className="text-sm text-gray-600 mb-2">
                                                {achievement.achievementDescription}
                                            </p>
                                            <div className="text-xs text-gray-400 mt-auto font-medium">
                                                Acquired: {formatDate(achv.achievedDate, 'long')}
                                            </div>
                                        </div>
                                        {achv.achievementTier && (
                                            <div className="absolute top-4 right-4 text-gray-300 font-black text-4xl opacity-20 pointer-events-none">
                                                {achv.achievementTier}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
