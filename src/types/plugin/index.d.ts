export interface InlineRelation {
    start: number;
    end: number;
    id: string;
    embed: boolean;
    label?: string;
}

export interface SyncNote {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    body: string;
    references: string[];
    embeds: string[];
    inlineRelations?: InlineRelation[];
}
