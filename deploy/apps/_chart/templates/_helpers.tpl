{{- define "esq.nome" -}}
{{- required "values.nome é obrigatório" .Values.nome -}}
{{- end -}}

{{- define "esq.rotulos" -}}
app.kubernetes.io/name: {{ include "esq.nome" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/part-of: esquadro
app.kubernetes.io/managed-by: {{ .Release.Service }}
owner: {{ .Values.dono }}
{{- end -}}

{{- define "esq.seletor" -}}
app.kubernetes.io/name: {{ include "esq.nome" . }}
{{- end -}}

{{- define "esq.imagem" -}}
{{- $repo := required "values.imagem.repositorio é obrigatório" .Values.imagem.repositorio -}}
{{- $digest := required "values.imagem.digest é obrigatório (sem tags mutáveis)" .Values.imagem.digest -}}
{{- if not (hasPrefix "sha256:" $digest) -}}{{- fail "imagem.digest deve começar com sha256:" -}}{{- end -}}
{{ $repo }}@{{ $digest }}
{{- end -}}
