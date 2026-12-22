interface Props {
  kind?: "error" | "info" | "success";
  children: React.ReactNode;
}

export function Notice({ kind = "info", children }: Props) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}
