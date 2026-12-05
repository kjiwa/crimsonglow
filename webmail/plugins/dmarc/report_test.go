package dmarc

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"
)

var now = time.Unix(1790100000, 0)

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func gz(t *testing.T, data []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := gzip.NewWriter(&buf)
	if _, err := w.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func zipped(t *testing.T, name string, data []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	f, err := w.Create(name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func mail(contentType, filename string, attachment []byte) []byte {
	return []byte(fmt.Sprintf("From: noreply@example.com\r\nSubject: Report Domain: crimsonglow.ca\r\n"+
		"MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n"+
		"--b\r\nContent-Type: text/plain\r\n\r\nReport attached.\r\n"+
		"--b\r\nContent-Type: %s; name=%q\r\nContent-Disposition: attachment; filename=%q\r\n"+
		"Content-Transfer-Encoding: base64\r\n\r\n%s\r\n--b--\r\n",
		contentType, filename, filename, base64.StdEncoding.EncodeToString(attachment)))
}

func TestDecodeMessageFormats(t *testing.T) {
	xml := fixture(t, "google.xml")
	tests := []struct {
		name string
		raw  []byte
	}{
		{"plain xml", mail("text/xml", "google.com!crimsonglow.ca!1.xml", xml)},
		{"gzip", mail("application/gzip", "google.com!crimsonglow.ca!1.xml.gz", gz(t, xml))},
		{"zip", mail("application/zip", "google.com!crimsonglow.ca!1.zip", zipped(t, "r.xml", xml))},
		{"octet-stream named gz", mail("application/octet-stream", "r.xml.gz", gz(t, xml))},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reports, skipped := decodeMessage(tt.raw)
			if skipped != 0 || len(reports) != 1 {
				t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
			}
			r := reports[0]
			if r.Org != "google.com" || r.ID != "1001" || r.Domain != "crimsonglow.ca" || r.Policy != "none" {
				t.Errorf("metadata: %+v", r)
			}
			if r.End.Unix() != 1790086399 || len(r.Records) != 1 {
				t.Errorf("range or records: %+v", r)
			}
			rec := r.Records[0]
			if rec.IP != "203.0.113.10" || rec.Count != 4 || rec.Disposition != "none" || rec.DKIM != "pass" || rec.SPF != "pass" {
				t.Errorf("record: %+v", rec)
			}
		})
	}
}

func TestDecodeMessageSinglePartGzip(t *testing.T) {
	body := base64.StdEncoding.EncodeToString(gz(t, fixture(t, "google.xml")))
	raw := []byte("Subject: r\r\nContent-Type: application/gzip; name=\"r.xml.gz\"\r\n" +
		"Content-Transfer-Encoding: base64\r\n\r\n" + body + "\r\n")
	reports, skipped := decodeMessage(raw)
	if skipped != 0 || len(reports) != 1 {
		t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
	}
}

func TestDecodeMessageMultiRecord(t *testing.T) {
	reports, skipped := decodeMessage(mail("text/xml", "m.xml", fixture(t, "multi.xml")))
	if skipped != 0 || len(reports) != 1 || len(reports[0].Records) != 2 {
		t.Fatalf("got %+v, %d skipped", reports, skipped)
	}
	if reports[0].Records[1].IP != "198.51.100.7" || reports[0].Records[1].Count != 3 {
		t.Errorf("second record: %+v", reports[0].Records[1])
	}
}

func TestDecodeMessageReadsPastAnUnknownCharsetPart(t *testing.T) {
	raw := []byte("From: noreply@example.com\r\nMIME-Version: 1.0\r\n" +
		"Content-Type: multipart/mixed; boundary=b\r\n\r\n" +
		"--b\r\nContent-Type: text/plain; charset=x-unknown\r\n\r\nReport attached.\r\n" +
		"--b\r\nContent-Type: text/xml; name=\"r.xml\"\r\nContent-Disposition: attachment; filename=\"r.xml\"\r\n\r\n" +
		string(fixture(t, "google.xml")) + "\r\n--b--\r\n")
	reports, skipped := decodeMessage(raw)
	if skipped != 0 || len(reports) != 1 {
		t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
	}
}

func TestDecodeMessageSkipsUnreadable(t *testing.T) {
	tests := map[string][]byte{
		"malformed xml":   mail("text/xml", "bad.xml", []byte("<feedback><record>")),
		"not a feedback":  mail("text/xml", "other.xml", []byte("<html></html>")),
		"corrupt gzip":    mail("application/gzip", "bad.xml.gz", []byte("\x1f\x8bnot gzip")),
		"zip without xml": mail("application/zip", "r.zip", zipped(t, "readme.txt", []byte("hi"))),
		"no attachment":   []byte("Subject: hello\r\nContent-Type: text/plain\r\n\r\nhi\r\n"),
		"not a message":   {},
	}
	for name, raw := range tests {
		t.Run(name, func(t *testing.T) {
			reports, skipped := decodeMessage(raw)
			if len(reports) != 0 || skipped != 1 {
				t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
			}
		})
	}
}

func TestDecodeMessageBoundsDecompression(t *testing.T) {
	filler := strings.Repeat("<!-- x -->", maxXMLBytes/10+1)
	bomb := []byte("<feedback>" + filler + "</feedback>")
	if len(bomb) <= maxXMLBytes {
		t.Fatal("bomb is too small to test the limit")
	}
	for name, raw := range map[string][]byte{
		"gzip": mail("application/gzip", "b.xml.gz", gz(t, bomb)),
		"zip":  mail("application/zip", "b.zip", zipped(t, "b.xml", bomb)),
	} {
		t.Run(name, func(t *testing.T) {
			if len(raw) > maxAttachmentBytes {
				t.Fatalf("attachment %d bytes exceeds the compressed limit, test is not exercising decompression", len(raw))
			}
			reports, skipped := decodeMessage(raw)
			if len(reports) != 0 || skipped != 1 {
				t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
			}
		})
	}
}

func TestDecodeMessageRejectsOversizedAttachment(t *testing.T) {
	big := bytes.Repeat([]byte{0x41}, maxAttachmentBytes+1)
	reports, skipped := decodeMessage(mail("application/gzip", "big.gz", big))
	if len(reports) != 0 || skipped != 1 {
		t.Fatalf("got %d reports, %d skipped", len(reports), skipped)
	}
}

func decodeFixtures(t *testing.T, names ...string) []Report {
	t.Helper()
	var all []Report
	for _, name := range names {
		reports, skipped := decodeMessage(mail("text/xml", name, fixture(t, name)))
		if skipped != 0 {
			t.Fatalf("%s skipped", name)
		}
		all = append(all, reports...)
	}
	return all
}

func TestSummarizeAggregatesAcrossReports(t *testing.T) {
	s := summarize(decodeFixtures(t, "google.xml", "multi.xml"), 0, now)

	if s.Totals != (Totals{Messages: 9, DMARC: 6, Failed: 3}) {
		t.Errorf("totals: %+v", s.Totals)
	}
	if len(s.Reports) != 2 || s.Reports[0].Messages+s.Reports[1].Messages != 9 {
		t.Errorf("reports: %+v", s.Reports)
	}
	if len(s.Sources) != 2 {
		t.Fatalf("sources: %+v", s.Sources)
	}
	a := s.Sources[0]
	if a.IP != "203.0.113.10" || a.Messages != 6 || a.DKIM != 6 || a.SPF != 4 || a.DMARC != 6 {
		t.Errorf("first source: %+v", a)
	}
	if strings.Join(a.Orgs, ",") != "google.com,outlook.com" || a.Dispositions["none"] != 6 {
		t.Errorf("first source orgs or dispositions: %+v", a)
	}
	b := s.Sources[1]
	if b.IP != "198.51.100.7" || b.DMARC != 0 || b.Messages != 3 {
		t.Errorf("second source: %+v", b)
	}
	if s.Verdict != (Verdict{State: "failing", FailedMessages: 3, FailedSources: 1}) {
		t.Errorf("verdict: %+v", s.Verdict)
	}
}

func TestSummarizeReadyWhenEverythingPasses(t *testing.T) {
	s := summarize(decodeFixtures(t, "google.xml"), 0, now)
	if s.Verdict.State != "ready" || s.Totals.Failed != 0 {
		t.Errorf("verdict: %+v totals: %+v", s.Verdict, s.Totals)
	}
}

func TestSummarizeDropsReportsOlderThanThirtyDays(t *testing.T) {
	s := summarize(decodeFixtures(t, "google.xml", "old.xml"), 0, now)
	if len(s.Reports) != 1 || s.Totals.Messages != 4 {
		t.Errorf("reports: %+v totals: %+v", s.Reports, s.Totals)
	}
}

func TestSummarizeEmptyAndSkipped(t *testing.T) {
	s := summarize(nil, 2, now)
	if s.Verdict.State != "empty" || s.Skipped != 2 || s.Reports == nil || s.Sources == nil {
		t.Errorf("summary: %+v", s)
	}
}

func TestSummarizeCountsAReportOnceWhenItArrivesTwice(t *testing.T) {
	once := summarize(decodeFixtures(t, "google.xml"), 0, now)
	twice := summarize(decodeFixtures(t, "google.xml", "google.xml"), 0, now)
	if len(twice.Reports) != 1 || twice.Totals.Messages != once.Totals.Messages {
		t.Errorf("reports: %d totals: %+v, want one report and %+v", len(twice.Reports), twice.Totals, once.Totals)
	}
}

func TestSummarizeSkipsAReportWithoutADateRange(t *testing.T) {
	reports := decodeFixtures(t, "google.xml")
	reports[0].End = time.Time{}
	s := summarize(reports, 0, now)
	if len(s.Reports) != 0 || s.Skipped != 1 {
		t.Errorf("reports: %d skipped: %d", len(s.Reports), s.Skipped)
	}
}

func TestDecodeMessageReadsAnUnknownTransferEncoding(t *testing.T) {
	attachment := "Content-Type: text/xml; name=\"r.xml\"\r\nContent-Disposition: attachment; filename=\"r.xml\"\r\n"
	for name, raw := range map[string]string{
		"top level": "From: noreply@example.com\r\nMIME-Version: 1.0\r\nContent-Transfer-Encoding: x-unknown\r\n" +
			attachment + "\r\n" + string(fixture(t, "google.xml")),
		"earlier part": "From: noreply@example.com\r\nMIME-Version: 1.0\r\n" +
			"Content-Type: multipart/mixed; boundary=b\r\n\r\n" +
			"--b\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: x-unknown\r\n\r\nReport attached.\r\n" +
			"--b\r\n" + attachment + "\r\n" + string(fixture(t, "google.xml")) + "\r\n--b--\r\n",
	} {
		reports, skipped := decodeMessage([]byte(raw))
		if skipped != 0 || len(reports) != 1 {
			t.Errorf("%s: got %d reports, %d skipped", name, len(reports), skipped)
		}
	}
}

func TestSummarizeSkipsAReportWithAnImplausibleCount(t *testing.T) {
	for _, count := range []int{-100, maxRecordCount + 1} {
		reports := decodeFixtures(t, "multi.xml")
		reports[0].Records = append(reports[0].Records, Record{IP: "203.0.113.10", Count: count, DKIM: "pass", SPF: "pass"})
		s := summarize(reports, 0, now)
		if len(s.Reports) != len(reports)-1 || s.Skipped != 1 {
			t.Errorf("count %d: reports: %d skipped: %d", count, len(s.Reports), s.Skipped)
		}
	}
}

func TestSummarizeSkipsAReportEndingInTheFuture(t *testing.T) {
	reports := decodeFixtures(t, "google.xml")
	reports[0].End = now.Add(maxFutureSkew + time.Hour)
	s := summarize(reports, 0, now)
	if len(s.Reports) != 0 || s.Skipped != 1 {
		t.Errorf("reports: %d skipped: %d", len(s.Reports), s.Skipped)
	}
	reports[0].End = now.Add(maxFutureSkew - time.Hour)
	if s := summarize(reports, 0, now); len(s.Reports) != 1 || s.Skipped != 0 {
		t.Errorf("within tolerance: reports: %d skipped: %d", len(s.Reports), s.Skipped)
	}
}

func TestSummarizeAdvisesTheNextPolicy(t *testing.T) {
	failing := decodeFixtures(t, "multi.xml")
	for name, tc := range map[string]struct {
		reports []Report
		want    string
	}{
		"none":                   {withPolicies(t, "none"), "quarantine"},
		"quarantine":             {withPolicies(t, "quarantine"), "reject"},
		"reject":                 {withPolicies(t, "reject"), ""},
		"raised to quarantine":   {withPolicies(t, "none", "quarantine"), "reject"},
		"lowered to none":        {withPolicies(t, "quarantine", "none"), "quarantine"},
		"raised to reject":       {withPolicies(t, "none", "reject"), ""},
		"unknown":                {withPolicies(t, "monitor"), ""},
		"newest names no policy": {withPolicies(t, "none", ""), "quarantine"},
		"missing":                {withPolicies(t, ""), ""},
		"failing":                {failing, ""},
		"nothing":                {nil, ""},
	} {
		t.Run(name, func(t *testing.T) {
			if got := summarize(tc.reports, 0, now).Verdict.Advice; got != tc.want {
				t.Errorf("advice %q, want %q", got, tc.want)
			}
		})
	}
}

func TestSummarizeHoldsAdviceUntilTheEvidenceIsComplete(t *testing.T) {
	for name, tc := range map[string]struct {
		days    int
		skipped int
		want    Verdict
	}{
		"one day":      {1, 0, Verdict{State: "ready", Held: "days", ReportedDays: 1, AdviceDays: adviceDays}},
		"short":        {adviceDays - 1, 0, Verdict{State: "ready", Held: "days", ReportedDays: adviceDays - 1, AdviceDays: adviceDays}},
		"enough":       {adviceDays, 0, Verdict{State: "ready", Advice: "quarantine", ReportedDays: adviceDays, AdviceDays: adviceDays}},
		"whole window": {windowDays + 5, 0, Verdict{State: "ready", Advice: "quarantine", ReportedDays: windowDays, AdviceDays: adviceDays}},
		"skipped":      {adviceDays, 1, Verdict{State: "ready", Held: "skipped", ReportedDays: adviceDays, AdviceDays: adviceDays}},
	} {
		t.Run(name, func(t *testing.T) {
			r := decodeFixtures(t, "google.xml")[0]
			r.Begin = r.End.Add(time.Second - time.Duration(tc.days)*24*time.Hour)
			if got := summarize([]Report{r}, tc.skipped, now).Verdict; got != tc.want {
				t.Errorf("verdict %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestSummarizeGivesNoAdviceAfterReject(t *testing.T) {
	reports := withPolicies(t, "reject")
	if v := summarize(reports, 1, now).Verdict; v.Advice != "" || v.Held != "" {
		t.Errorf("verdict %+v", v)
	}
}

// withPolicies returns one report per policy, oldest first, covering enough days for advice.
func withPolicies(t *testing.T, policies ...string) []Report {
	t.Helper()
	var reports []Report
	for i, policy := range policies {
		r := decodeFixtures(t, "google.xml")[0]
		r.ID = fmt.Sprint(i)
		r.Policy = policy
		r.End = r.End.Add(time.Duration(i-len(policies)) * time.Hour)
		r.Begin = r.End.Add(-adviceDays * 24 * time.Hour)
		reports = append(reports, r)
	}
	return reports
}

func TestParseReportFoldsKeywordCaseAndSpacing(t *testing.T) {
	data := strings.NewReplacer(
		"<p>none</p>", "<p> None </p>",
		"<disposition>none</disposition>", "<disposition>\n None\n</disposition>",
	).Replace(string(fixture(t, "google.xml")))
	r, err := parseReport([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	if r.Policy != "none" || r.Records[0].Disposition != "none" {
		t.Errorf("policy %q, disposition %q", r.Policy, r.Records[0].Disposition)
	}
}

func TestSummaryCarriesNoUnreadKeys(t *testing.T) {
	data, err := json.Marshal(summarize(decodeFixtures(t, "google.xml"), 0, now))
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Reports []map[string]any `json:"reports"`
		Totals  map[string]any   `json:"totals"`
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		got  map[string]any
		want string
	}{
		"report row": {got.Reports[0], "id messages org"},
		"totals":     {got.Totals, "dmarc failed messages"},
	} {
		keys := make([]string, 0, len(tc.got))
		for key := range tc.got {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		if joined := strings.Join(keys, " "); joined != tc.want {
			t.Errorf("%s carries %q, want %q", name, joined, tc.want)
		}
	}
}
