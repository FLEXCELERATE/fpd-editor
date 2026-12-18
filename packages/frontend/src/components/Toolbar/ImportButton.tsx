/** Button that imports an FPD text, VDI 3682 XML or AutomationML file. */

import { useCallback, useRef, useState } from 'react';
import { fpdService } from '../../services/fpdService';
import { showToast } from '../Toast/Toast';

interface ImportButtonProps {
    /** `importWarnings`: what the file held that could not be taken over. */
    onImport: (source: string, importWarnings: string[]) => void;
    disabled?: boolean;
}

const ACCEPTED_TYPES = '.fpd,.fpb,.txt,.xml,.aml';

export function ImportButton({ onImport, disabled }: ImportButtonProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [importing, setImporting] = useState(false);

    const handleClick = useCallback(() => {
        inputRef.current?.click();
    }, []);

    const handleFileChange = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (!file) return;

            setImporting(true);
            try {
                const content = await file.text();
                const { source, importWarnings } = fpdService.importFile(content, file.name);
                onImport(source, importWarnings);
            } catch (err) {
                showToast(err instanceof Error ? err.message : 'Import failed');
            } finally {
                setImporting(false);
                // Without this, choosing the same file again would not fire a change.
                if (inputRef.current) {
                    inputRef.current.value = '';
                }
            }
        },
        [onImport],
    );

    return (
        <>
            <button
                className="toolbar__button"
                onClick={handleClick}
                disabled={disabled || importing}
                aria-label="Import FPD or XML file"
            >
                {importing ? 'Importing…' : 'Import'}
            </button>
            <input
                ref={inputRef}
                type="file"
                accept={ACCEPTED_TYPES}
                onChange={handleFileChange}
                style={{ display: 'none' }}
                aria-hidden="true"
            />
        </>
    );
}
