package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"sync"
)

// 浏览器规定的格式：四个字节的长度，后面跟一段 JSON。回给浏览器的一条不能超过 1 MB
const maxIn, maxOut = 32 << 20, 1000 << 10

type request struct {
	ID string `json:"id"`
	Op string `json:"op"`
	A  struct {
		Prompt string `json:"prompt"`
		Model  string `json:"model"`
	} `json:"a"`
}

type reply struct {
	ID   string `json:"id"`
	OK   bool   `json:"ok"`
	R    any    `json:"r,omitempty"`
	Code string `json:"code,omitempty"`
	Why  string `json:"why,omitempty"`
}

// 出错时给网页一个代号，网页按代号告诉人差哪一步。raw 是 agy 的英文原话，只写进日志
type fault struct{ code, why, raw string }

func (f *fault) Error() string { return strings.Join([]string{f.code, f.why, f.raw}, " ") }

func bad(code, why string) error { return &fault{code: code, why: why} }

func read(r io.Reader) (*request, error) {
	var n uint32
	if err := binary.Read(r, binary.NativeEndian, &n); err != nil {
		return nil, err
	}
	if n > maxIn {
		return nil, errors.New("消息太大")
	}
	b := make([]byte, n)
	if _, err := io.ReadFull(r, b); err != nil {
		return nil, err
	}
	q := &request{}
	return q, json.Unmarshal(b, q)
}

func write(w io.Writer, m reply) error {
	b, err := json.Marshal(m)
	if err == nil && len(b) > maxOut {
		b, err = json.Marshal(reply{ID: m.ID, Code: "failed", Why: "回答太长"})
	}
	if err != nil {
		return err
	}
	_, err = w.Write(append(binary.NativeEndian.AppendUint32(nil, uint32(len(b))), b...))
	return err
}

// 一直收发到浏览器断开。断开时，还在运行的 agy 一起停掉
func serve(in io.Reader, out io.Writer, g *agy) {
	ctx, stop := context.WithCancel(context.Background())
	var all sync.WaitGroup
	var mu sync.Mutex
	defer g.tidy.Wait()
	defer all.Wait()
	defer stop()
	for {
		q, err := read(in)
		if err != nil {
			return
		}
		all.Go(func() {
			r, err := g.do(ctx, q)
			m := reply{ID: q.ID, OK: err == nil, R: r}
			if err != nil {
				f := &fault{code: "failed", why: err.Error()}
				errors.As(err, &f)
				m.Code, m.Why = f.code, f.why
			}
			mu.Lock()
			defer mu.Unlock()
			if write(out, m) != nil {
				stop()
			}
		})
	}
}
