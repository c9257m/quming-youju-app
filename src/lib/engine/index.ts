/* 引擎与数据以 JS 模块复用原型实现，这里集中导出并放宽类型 */
import { DB } from "./db.js";
import { Engine } from "./engine.js";

export const engineData: any = DB;
export const engine: any = Engine;
