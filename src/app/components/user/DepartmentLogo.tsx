import { useState } from 'react';
import { getDepartmentLogo } from '@/app/views/formatters';
import usjrLogo from '@/assets/usjr-logo.png';

const SEA_LOGO_PATH = '/images/logos/sea.png';

export interface DepartmentLogoProps {
    degreeAbbr?: string | null;
    alt?: string;
    className?: string;
}

export function DepartmentLogo({
    degreeAbbr,
    alt = 'Department logo',
    className = 'w-16 h-16 rounded-full object-contain bg-white border border-gray-100 p-1 shrink-0',
}: DepartmentLogoProps) {
    const expectedSrc = getDepartmentLogo(degreeAbbr);
    const [src, setSrc] = useState<string>(expectedSrc);
    const [prevExpected, setPrevExpected] = useState<string>(expectedSrc);

    if (expectedSrc !== prevExpected) {
        setPrevExpected(expectedSrc);
        setSrc(expectedSrc);
    }

    const handleError = () => {
        setSrc((prev) => {
            if (prev !== SEA_LOGO_PATH && prev !== usjrLogo) {
                return SEA_LOGO_PATH;
            }
            if (prev !== usjrLogo) {
                return usjrLogo;
            }
            return prev;
        });
    };

    return (
        <img
            src={src}
            alt={alt}
            className={className}
            onError={src === usjrLogo ? undefined : handleError}
        />
    );
}
