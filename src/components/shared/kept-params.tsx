import { otherParams, type PageParams } from "./page-params";

/**
 * Hidden inputs that carry the page's other choices through a GET form that sends only its own
 * fields (`own`), so submitting it keeps the rest of the page as it was (page review).
 */
export function KeptParams({
  params,
  own,
}: {
  params: PageParams | undefined;
  own: readonly string[];
}) {
  return otherParams(params ?? {}, own).map(([name, value], i) => (
    <input key={`${name}:${i}`} type="hidden" name={name} value={value} />
  ));
}
