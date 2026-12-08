import { Form as RouteForm, useRouteLoaderData } from "react-router";
import type { FormProps } from "react-router";
import type { loader } from "../root";

export function Form({ children, ...props }: FormProps) {
  const root = useRouteLoaderData<typeof loader>("root");
  return <RouteForm {...props}>
    {String(props.method).toLowerCase() === "post" && <input type="hidden" name="csrf" value={root?.csrf ?? ""} />}
    {children}
  </RouteForm>;
}
