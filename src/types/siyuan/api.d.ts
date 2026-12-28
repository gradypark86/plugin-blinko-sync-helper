export interface IResGetNotebookConf {
    box: string;
    conf: NotebookConf;
    name: string;
}

export interface IReslsNotebooks {
    notebooks: Notebook[];
}

export interface IResdoOperations {
    doOperations: doOperation[];
    undoOperations: doOperation[] | null;
}

export interface IResGetBlockKramdown {
    id: BlockId;
    kramdown: string;
}

export interface IResGetChildBlock {
    id: BlockId;
    type: BlockType;
    subType?: BlockSubType;
    subtype?: BlockSubType;
    content?: string;
    markdown?: string;
}

export interface IResGetTemplates {
    content: string;
    path: string;
}

export interface IResReadDir {
    isDir: boolean;
    isSymlink: boolean;
    name: string;
}

