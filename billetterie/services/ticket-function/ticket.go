package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"strings"

	"rsc.io/qr"
)

// Signer fabrique et vérifie le jeton du QR code : la référence et une signature HMAC.
// Sans le secret, impossible de fabriquer un billet valide pour une autre référence.
type Signer struct{ secret []byte }

func (s Signer) mac(reference string) string {
	h := hmac.New(sha256.New, s.secret)
	h.Write([]byte("billet:" + reference))
	return base64.RawURLEncoding.EncodeToString(h.Sum(nil)[:16])
}

// Token renvoie « REFERENCE.signature ».
func (s Signer) Token(reference string) string {
	return reference + "." + s.mac(reference)
}

// Verify renvoie la référence d'un jeton, si sa signature est la bonne.
func (s Signer) Verify(token string) (string, bool) {
	reference, signature, found := strings.Cut(token, ".")
	if !found || reference == "" || len(reference) > 16 {
		return "", false
	}
	return reference, hmac.Equal([]byte(signature), []byte(s.mac(reference)))
}

// QRSVG dessine le QR code en SVG : un seul chemin, net à toutes les tailles, sans image à héberger.
func QRSVG(text string) (string, error) {
	code, err := qr.Encode(text, qr.M)
	if err != nil {
		return "", err
	}
	const quiet = 4 // marge blanche exigée autour du code
	size := code.Size + 2*quiet
	var path strings.Builder
	for y := 0; y < code.Size; y++ {
		for x := 0; x < code.Size; {
			if !code.Black(x, y) {
				x++
				continue
			}
			start := x
			for x < code.Size && code.Black(x, y) {
				x++
			}
			fmt.Fprintf(&path, "M%d %dh%dv1h-%dz", start+quiet, y+quiet, x-start, x-start)
		}
	}
	return fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges" role="img" aria-label="QR code du billet"><rect width="100%%" height="100%%" fill="#fff"/><path fill="#000" d="%s"/></svg>`,
		size, size, path.String()), nil
}
