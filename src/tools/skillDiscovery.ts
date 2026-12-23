/** Compatibility tools for clients without MCP Skills protocol support. */
import { z } from "zod";
import type { SkillCatalogEntry } from "../skills.js";
import { skillCatalog } from "../skills.js";
import type { ToolDefinition } from "./definitions.js";

export const skillDiscoveryDefinitions: ToolDefinition[] = [
  { name: "searchSkills", description: "At the beginning of each conversation, call searchSkills() once to discover available Skills before choosing tools for the task. Search by keywords or globbed full name as needed; use describeSkill({name}) to inspect relevant metadata and read the returned SKILL.md path using read(). Use pageSize (1–100, default 50) with offset (default 0) to retrieve all matches. The legacy limit option selects the first page. Responses are bounded by UTF-8 bytes; oversized metadata is listed in omitted and can be inspected with describeSkill(). Do not repeat initial discovery on every tool call.", annotations: {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}, inputSchema: {type:"object",properties:{query:{type:"string"},name:{type:"string",description:"Glob pattern matching the full unique Skill name"},limit:{type:"integer",minimum:1},pageSize:{type:"integer",minimum:1,maximum:100},offset:{type:"integer",minimum:0}},required:[]} },
  { name: "describeSkill", description: "Describe one Skill by its full unique name. Returns metadata and SKILL.md path, not its contents. Read the path using read({path,offset?,limit?}).", annotations: {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}, inputSchema: {type:"object",properties:{name:{type:"string",description:"Full unique Skill name, e.g. mattpocock/engineering/code-review"}},required:["name"]} },
];

const searchSchema = z.object({query:z.string().optional(),name:z.string().optional(),limit:z.number().int().positive().max(100).optional(),pageSize:z.number().int().positive().max(100).optional(),offset:z.number().int().nonnegative().optional()}).refine(o=>o.limit===undefined||o.pageSize===undefined,{message:"Use either limit or pageSize"});
const MAX_PAGE_BYTES = 12 * 1024;
const MAX_SKILL_BYTES = 4 * 1024;
const describeSchema = z.object({name:z.string().min(1)});
const glob = (value:string, pattern?:string) => !pattern || new RegExp("^"+pattern.split(/([*?])/).map(part=>part==="*" ? ".*" : part==="?" ? "." : part.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("")+"$","i").test(value);
const fullName = (s:{namespace:string;name:string}) => s.namespace.slice("skills/".length)+"/"+s.name;
const skillFields = (s:{name:string;description:string;frontmatter:Record<string,unknown>}) => ({...s.frontmatter,name:s.name,description:s.description});

export function paginateSkillEntries(entries: Array<SkillCatalogEntry & {name:string}>, options: {pageSize:number;offset:number}) {
  const skills: Record<string, unknown>[] = [];
  const omitted: string[] = [];
  let bytes = 0;
  let consumed = options.offset;
  for (let index = options.offset; index < entries.length && skills.length < options.pageSize; index++) {
    const item = skillFields(entries[index]);
    const size = Buffer.byteLength(JSON.stringify(item), "utf8") + (skills.length ? 1 : 0);
    if (size > MAX_SKILL_BYTES) { omitted.push(entries[index].name); consumed = index + 1; continue; }
    if (bytes + size > MAX_PAGE_BYTES) break;
    skills.push(item);
    bytes += size;
    consumed = index + 1;
  }
  const page = {skills,total:entries.length,offset:options.offset,nextOffset:consumed < entries.length ? consumed : null,omitted};
  while (Buffer.byteLength(JSON.stringify(page), "utf8") > MAX_PAGE_BYTES && page.skills.length) {
    const last = page.skills.pop()!;
    bytes -= Buffer.byteLength(JSON.stringify(last), "utf8");
    page.omitted.push(String(last.name));
  }
  return page;
}

export async function handleSkillDiscovery(name:string,args:unknown) {
  const catalog = await skillCatalog();
  const entries = catalog.map(s=>({...s,name:fullName(s)}));
  if(name==="searchSkills") {
    const options = searchSchema.parse(args ?? {});
    const words = (options.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const found = entries.filter(s=>glob(s.name,options.name) && words.every(w=>(s.name+" "+s.description).toLowerCase().includes(w)));
    const pageSize = options.pageSize ?? options.limit ?? 50;
    const start = options.offset ?? 0;
    const page = paginateSkillEntries(found, {pageSize,offset:start});
    return {content:[{type:"text" as const,text:JSON.stringify(page)}]};
  }
  if(name==="describeSkill") {
    const {name:target} = describeSchema.parse(args);
    const found = entries.find(s=>s.name===target);
    if(!found) throw new Error("Skill not found: "+target);
    return {content:[{type:"text" as const,text:JSON.stringify({...found,...skillFields(found)})}]};
  }
  throw new Error("Unknown tool: "+name);
}
