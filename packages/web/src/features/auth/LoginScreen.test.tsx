import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LoginScreen } from "./LoginScreen";

describe("LoginScreen", () => {
  it("explains an unreachable server in one sentence and keeps Retry next to it", () => {
    const onRetry = vi.fn();
    render(
      <LoginScreen
        status={null}
        loading={false}
        error="Erro 404 em GET /auth/me"
        onRetry={onRetry}
      />
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Não consegui falar com o servidor.");
    expect(alert).toHaveTextContent("Erro 404 em GET /auth/me");
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows no error block while the server answers", () => {
    render(
      <LoginScreen
        status={{ authenticated: false, enabled: true } as never}
        loading={false}
        error={null}
        onRetry={() => {}}
      />
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Entrar com GitHub" })).toBeInTheDocument();
  });
});
