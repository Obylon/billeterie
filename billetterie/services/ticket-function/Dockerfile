# Compilée pour la plateforme cible depuis celle de la machine de build : pas d'émulation, image minuscule.
FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /ticket .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /ticket /ticket
USER 65532
EXPOSE 8080
ENTRYPOINT ["/ticket"]
