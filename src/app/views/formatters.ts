import { format } from 'date-fns';
import { SiFacebook, SiX, SiInstagram } from 'react-icons/si';
import { FaLinkedin } from 'react-icons/fa';

export const DEFAULT_PROFILE = "/images/engineer.png"

export function formatCurrency(value: number): string {
    return new Intl.NumberFormat('en-PH', {
        style: 'currency',
        currency: 'PHP',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(value);
}

export type DateFormatPreset = 'long' | 'short' | 'full' | 'datetime' | 'iso';

const DATE_FORMAT_PATTERNS: Record<DateFormatPreset, string> = {
    long: 'MMMM d, yyyy',
    short: 'MMM d, yyyy',
    full: 'EEEE, MMMM d, yyyy',
    datetime: 'MMM d, yyyy, h:mm a',
    iso: 'yyyy-MM-dd'
};

export function formatDate(
    dateInput: Date | string | number | null | undefined,
    styleOrPattern: DateFormatPreset | string = 'long',
    fallback: string = 'N/A'
): string {
    if (!dateInput) return fallback;
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(date.getTime())) return fallback;

    const pattern =
        styleOrPattern in DATE_FORMAT_PATTERNS
            ? DATE_FORMAT_PATTERNS[styleOrPattern as DateFormatPreset]
            : styleOrPattern;

    return format(date, pattern);
}


export function getStatusColor(statusName: string): string {
    const format = (statusName || '').toLowerCase().trim();
    switch (format) {
        case 'completed':
        case 'accepted':
        case 'approved':
        case 'verified':
            return 'bg-green-100 text-green-700';
        case 'processing':
        case 'pending':
        case 'review':
            return 'bg-yellow-100 text-yellow-700';
        case 'dubious':
            return 'bg-orange-100 text-orange-700';
        case 'failed':
        case 'blocked':
        case 'rejected':
        case 'banned':
        case 'suspended':
            return 'bg-red-100 text-red-700';
        case 'archived':
            return 'bg-slate-100 text-slate-700';
        case 'official':
            return 'bg-blue-100 text-blue-700';
        default:
            return 'bg-gray-100 text-gray-700';
    }
}

export function getCategoryColor(category: string): string {
    const format = (category || '').toLowerCase().trim();
    if (format.includes('reunion')) return 'bg-blue-600 hover:bg-blue-700 text-white';
    if (format.includes('workshop')) return 'bg-purple-600 hover:bg-purple-700 text-white';
    if (format.includes('conference')) return 'bg-indigo-600 hover:bg-indigo-700 text-white';
    if (format.includes('network')) return 'bg-pink-600 hover:bg-pink-700 text-white';
    if (format.includes('sport')) return 'bg-brand-primary hover:bg-orange-700 text-white';
    if (format.includes('virtual')) return 'bg-teal-600 hover:bg-teal-700 text-white';
    if (format.includes('announcement') || format.includes('news')) return 'bg-blue-600 hover:bg-blue-700 text-white';
    if (format.includes('career') || format.includes('job')) return 'bg-emerald-600 hover:bg-emerald-700 text-white';
    if (format.includes('spotlight') || format.includes('stories') || format.includes('story')) return 'bg-amber-600 hover:bg-amber-700 text-white';
    if (format.includes('donation') || format.includes('giving')) return 'bg-rose-600 hover:bg-rose-700 text-white';
    if (format.includes('other')) return 'bg-slate-600 hover:bg-slate-700 text-white';
    if (format.includes('official')) return 'bg-brand-primary hover:bg-brand-primary-hover text-white';
    if (format.includes('regular')) return 'bg-brand-accent hover:bg-brand-accent-hover text-white';
    return 'bg-brand-primary hover:bg-brand-primary-hover text-white'; // default orange
}

export function getBankColor(bankName: string): string {
    const format = bankName.toLowerCase().trim();
    if (format.includes('bdo')) return '#003B8E';
    if (format.includes('bpi')) return '#B11116';
    if (format.includes('metrobank')) return '#005BAC';
    if (format.includes('land bank') || format.includes('landbank')) return '#00843D';
    if (format.includes('pnb') || format.includes('philippine national bank')) return '#F58220';
    if (format.includes('security bank')) return '#0055A4';
    if (format.includes('unionbank') || format.includes('union bank')) return '#F36F21';
    if (format.includes('rcbc')) return '#0054A6';
    if (format.includes('china bank') || format.includes('chinabank')) return '#00843D';
    if (format.includes('eastwest')) return '#C2185B';
    if (format.includes('psbank')) return '#00529B';
    if (format.includes('maybank')) return '#FFC20E';
    if (format.includes('bank of commerce')) return '#00539F';
    if (format.includes('robinsons')) return '#00529B';
    if (format.includes('dbp') || format.includes('development bank')) return '#00529C';
    if (format.includes('gcash')) return '#007DF2';
    if (format.includes('maya')) return '#00C25A';
    if (format.includes('qrph')) return '#FCD116';
    if (format.includes('grab')) return '#00B14F';

    // Fallback colors for banks not specified
    const fallbacks = ['#64748b', '#78716c', '#0f766e', '#0369a1', '#6d28d9', '#be123c', '#c2410c'];

    // Generate a consistent pseudo-random color based on the string length and char codes
    let hash = 0;
    for (let i = 0; i < format.length; i++) {
        hash = format.charCodeAt(i) + ((hash << 5) - hash);
    }
    return fallbacks[Math.abs(hash) % fallbacks.length];
}

export const SOCIAL_LINKS = [
    { label: 'Facebook', url: 'https://www.facebook.com/usjr.official', icon: SiFacebook },
    { label: 'X', url: 'https://x.com/USJR_official', icon: SiX },
    { label: 'Instagram', url: 'https://www.instagram.com/usjr_official/', icon: SiInstagram },
    { label: 'LinkedIn', url: 'https://www.linkedin.com/school/usjrofficial/', icon: FaLinkedin },
];

const DEPARTMENT_LOGO_ABBRS = new Set(['BSME', 'BSCE', 'BSIE', 'BSEE', 'BSECE', 'BSCPE']);

export function getDegreeBadgeClass(degree?: string | null): string {
    switch ((degree || '').trim().toUpperCase()) {
        case 'SEA': return 'bg-[#d97706] text-white border-[#b45309]';
        case 'BSME': return 'bg-[#134f5c] text-white border-[#0c343d]';
        case 'BSCE': return 'bg-[#1155cc] text-white border-[#0d42a0]';
        case 'BSIE': return 'bg-[#7e22ce] text-white border-[#6b21a8]';
        case 'BSEE': return 'bg-[#bf9000] text-white border-[#9e7700]';
        case 'BSECE': return 'bg-[#4a86e8] text-white border-[#3c78d8]';
        case 'BSCPE': return 'bg-[#38761d] text-white border-[#274e13]';
        default: return 'bg-gray-100 text-gray-600 border-gray-200';
    }
}

export function getDepartmentLogo(degreeAbbr?: string | null): string {
    const normalized = (degreeAbbr || '').trim().toUpperCase();
    if (DEPARTMENT_LOGO_ABBRS.has(normalized)) {
        return `/images/logos/${normalized.toLowerCase()}.png`;
    }
    return '/images/logos/sea.png';
}
