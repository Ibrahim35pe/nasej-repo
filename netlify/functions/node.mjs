import { makeFetchHandler } from "../../nasej-node.mjs";
const handler = makeFetchHandler({ peers: ["https://nasej.pages.dev", "https://nasej-net-gw.pages.dev"] });
export default (req) => handler(req);
export const config = { path: "/*" };
