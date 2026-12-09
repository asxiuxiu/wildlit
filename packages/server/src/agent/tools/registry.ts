import type {
  ToolName,
  ListChaptersInput,
  ReadBlocksInput,
  SearchBookInput,
  CreateNodeInput,
  CreateEdgeInput,
  RequestScopeExpandInput,
  ConcludeInput,
} from '@inkframe/shared';
import type { ToolContext } from './context';
import { listChapters } from './listChapters';
import { readBlocks } from './readBlocks';
import { searchBook } from './searchBook';
import { createNode } from './createNode';
import { createEdge } from './createEdge';
import { requestScopeExpand } from './requestScopeExpand';
import { conclude } from './conclude';

export interface ToolRegistry {
  list_chapters: (ctx: ToolContext, input: ListChaptersInput) => ReturnType<typeof listChapters>;
  read_blocks: (ctx: ToolContext, input: ReadBlocksInput) => ReturnType<typeof readBlocks>;
  search_book: (ctx: ToolContext, input: SearchBookInput) => ReturnType<typeof searchBook>;
  create_node: (ctx: ToolContext, input: CreateNodeInput) => ReturnType<typeof createNode>;
  create_edge: (ctx: ToolContext, input: CreateEdgeInput) => ReturnType<typeof createEdge>;
  request_scope_expand: (
    ctx: ToolContext,
    input: RequestScopeExpandInput,
  ) => ReturnType<typeof requestScopeExpand>;
  conclude: (ctx: ToolContext, input: ConcludeInput) => ReturnType<typeof conclude>;
}

export const toolRegistry: ToolRegistry = {
  list_chapters: listChapters,
  read_blocks: readBlocks,
  search_book: searchBook,
  create_node: createNode,
  create_edge: createEdge,
  request_scope_expand: requestScopeExpand,
  conclude,
};

export function getTool(name: ToolName): ToolRegistry[ToolName] {
  return toolRegistry[name];
}
