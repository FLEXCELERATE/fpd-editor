import { createContext, useContext, ReactNode } from 'react';

interface EditorContextValue {
    source: string;
    /** True from a change of the text until it has been parsed. */
    loading: boolean;
    /** Whether the text, as last parsed, has errors. */
    hasErrors: boolean;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({
    value,
    children,
}: {
    value: EditorContextValue;
    children: ReactNode;
}) {
    return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditorContext(): EditorContextValue {
    const ctx = useContext(EditorContext);
    if (!ctx) throw new Error('useEditorContext must be used within EditorProvider');
    return ctx;
}
