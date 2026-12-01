import { z } from 'zod';
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js';

// Validate known MCP fields without returning Zod's parsed (potentially stripped) object.
export const LosslessCatalogSchema = z.custom(value => ListToolsResultSchema.safeParse(value).success);
