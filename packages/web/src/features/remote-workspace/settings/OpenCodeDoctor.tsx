import { useQuery } from "@tanstack/react-query";
import type { EngineDoctorCheck, EngineDoctorStatus } from "@vibe-code/shared";
import { api } from "../../../api/client";
import { Button } from "../../../ui/Button";
import { Icon } from "../Icon";

const DOT: Record<EngineDoctorStatus, string> = {
  ok: "waiting",
  warn: "review",
  error: "failed",
};

function CheckRow({ check }: { check: EngineDoctorCheck }) {
  return (
    <li className={`rw-doctor-row ${check.status}`}>
      <span className={`rw-status-dot ${DOT[check.status]}`} aria-hidden="true" />
      <div>
        <strong>{check.title}</strong>
        <p>{check.detail}</p>
        {check.hint && <small>{check.hint}</small>}
      </div>
    </li>
  );
}

/**
 * Live readiness report for the OpenCode harness: CLI + generation, transport,
 * credentials and the model catalog the selector will actually see.
 */
export function OpenCodeDoctor() {
  const doctor = useQuery({
    queryKey: ["engine-doctor", "opencode"],
    queryFn: () => api.engines.doctor("opencode"),
    staleTime: 30_000,
    retry: 0,
  });

  const report = doctor.data;
  const worst = report?.checks.some((item) => item.status === "error")
    ? "error"
    : report?.checks.some((item) => item.status === "warn")
      ? "warn"
      : "ok";

  return (
    <section className="rw-settings-card">
      <div className="rw-card-heading">
        <h2>
          Integração com o OpenCode
          {report && (
            <span className={`rw-doctor-badge ${worst}`}>
              {report.version ? `v${report.version} · ${report.generation}` : "sem CLI"}
            </span>
          )}
        </h2>
        <p>
          O que este servidor vai usar no próximo turno: binário e geração, transporte, credenciais
          e catálogo. O diagnóstico não mostra chaves.
        </p>
      </div>
      {doctor.isPending && <p className="rw-section-note">Verificando o harness…</p>}
      {doctor.isError && (
        <p className="rw-section-note" role="alert">
          Não foi possível consultar o diagnóstico: {doctor.error.message}
        </p>
      )}
      {report && (
        <>
          <ul className="rw-doctor-list">
            {report.checks.map((check) => (
              <CheckRow key={check.id} check={check} />
            ))}
          </ul>
          <span className="rw-pr-actions">
            <Button
              loading={doctor.isFetching}
              onClick={() => void doctor.refetch()}
              disabled={doctor.isFetching}
            >
              <Icon name="refresh" size={14} /> Rodar de novo
            </Button>
            <small role="status">
              Verificado {new Date(report.checkedAt).toLocaleTimeString("pt-BR")}
            </small>
          </span>
        </>
      )}
    </section>
  );
}
