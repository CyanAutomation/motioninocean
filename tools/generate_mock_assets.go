// Command generate_mock_assets pre-renders mock camera JPEGs with Go's standard library.
// Run: go run tools/generate_mock_assets.go
package main

import (
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
)

var sizes = []image.Point{{640, 480}, {1280, 720}, {1920, 1080}}
var qualities = []int{75, 85, 90}

func main() {
	source := flag.String("source", "pi_camera_in_docker/static/img/mio/mio_mock_stream.png", "source Mio PNG artwork")
	output := flag.String("output", "pi_camera_in_docker/static/img/mio/mock_frames", "output directory")
	verify := flag.Bool("verify", false, "decode every generated JPEG and verify its dimensions")
	flag.Parse()

	if *verify {
		verifyAssets(*output, *source)
		return
	}
	file, err := os.Open(*source)
	check(err)
	artwork, err := png.Decode(file)
	check(err)
	check(file.Close())
	check(os.MkdirAll(*output, 0755))

	for _, size := range sizes {
		for _, quality := range qualities {
			name := fmt.Sprintf("%dx%d_q%d.jpg", size.X, size.Y, quality)
			check(writeJPEG(filepath.Join(*output, "mio_"+name), resize(artwork, size), quality))
			check(writeJPEG(filepath.Join(*output, "black_"+name), image.NewRGBA(image.Rect(0, 0, size.X, size.Y)), quality))
		}
	}
}

func resize(src image.Image, size image.Point) *image.RGBA {
	out := image.NewRGBA(image.Rect(0, 0, size.X, size.Y))
	bounds := src.Bounds()
	for y := 0; y < size.Y; y++ {
		sy := (float64(y)+0.5)*float64(bounds.Dy())/float64(size.Y) - 0.5
		sy = clampCoordinate(sy, bounds.Dy()-1)
		y0 := int(sy)
		y1 := clamp(y0+1, 0, bounds.Dy()-1)
		fy := sy - float64(y0)
		for x := 0; x < size.X; x++ {
			sx := (float64(x)+0.5)*float64(bounds.Dx())/float64(size.X) - 0.5
			sx = clampCoordinate(sx, bounds.Dx()-1)
			x0 := int(sx)
			x1 := clamp(x0+1, 0, bounds.Dx()-1)
			fx := sx - float64(x0)
			c00 := color.NRGBAModel.Convert(src.At(bounds.Min.X+x0, bounds.Min.Y+y0)).(color.NRGBA)
			c10 := color.NRGBAModel.Convert(src.At(bounds.Min.X+x1, bounds.Min.Y+y0)).(color.NRGBA)
			c01 := color.NRGBAModel.Convert(src.At(bounds.Min.X+x0, bounds.Min.Y+y1)).(color.NRGBA)
			c11 := color.NRGBAModel.Convert(src.At(bounds.Min.X+x1, bounds.Min.Y+y1)).(color.NRGBA)
			channel := func(a, b, c, d uint8) uint8 {
				top := float64(a)*(1-fx) + float64(b)*fx
				bottom := float64(c)*(1-fx) + float64(d)*fx
				return uint8(top*(1-fy) + bottom*fy + 0.5)
			}
			r := channel(c00.R, c10.R, c01.R, c11.R)
			g := channel(c00.G, c10.G, c01.G, c11.G)
			b := channel(c00.B, c10.B, c01.B, c11.B)
			a := channel(c00.A, c10.A, c01.A, c11.A)
			out.Set(x, y, color.RGBA{R: multiplyAlpha(r, a), G: multiplyAlpha(g, a), B: multiplyAlpha(b, a), A: 255})
		}
	}
	return out
}

func multiplyAlpha(channel, alpha uint8) uint8 {
	return uint8(uint16(channel) * uint16(alpha) / 255)
}

func clampCoordinate(value float64, maximum int) float64 {
	if value < 0 {
		return 0
	}
	if value > float64(maximum) {
		return float64(maximum)
	}
	return value
}

func clamp(value, minimum, maximum int) int {
	if value < minimum {
		return minimum
	}
	if value > maximum {
		return maximum
	}
	return value
}

func writeJPEG(path string, img image.Image, quality int) (err error) {
	file, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tempPath := file.Name()
	closed := false
	defer func() {
		if !closed {
			_ = file.Close()
		}
		if err != nil {
			_ = os.Remove(tempPath)
		}
	}()

	if err = jpeg.Encode(file, img, &jpeg.Options{Quality: quality}); err != nil {
		return fmt.Errorf("encode JPEG %s: %w", path, err)
	}
	if err = file.Chmod(0644); err != nil {
		return fmt.Errorf("set JPEG permissions %s: %w", path, err)
	}
	if err = file.Close(); err != nil {
		closed = true
		return fmt.Errorf("close JPEG %s: %w", path, err)
	}
	closed = true
	if err = os.Rename(tempPath, path); err != nil {
		return fmt.Errorf("replace JPEG %s: %w", path, err)
	}
	return nil
}

func verifyAssets(root, source string) {
	sourceFile, err := os.Open(source)
	check(err)
	artwork, err := png.Decode(sourceFile)
	check(err)
	check(sourceFile.Close())

	for _, size := range sizes {
		for _, quality := range qualities {
			for _, kind := range []string{"mio", "black"} {
				path := filepath.Join(root, fmt.Sprintf("%s_%dx%d_q%d.jpg", kind, size.X, size.Y, quality))
				file, err := os.Open(path)
				check(err)
				img, err := jpeg.Decode(file)
				check(err)
				check(file.Close())
				if img.Bounds().Dx() != size.X || img.Bounds().Dy() != size.Y {
					check(fmt.Errorf("%s has dimensions %v", path, img.Bounds().Size()))
				}
				if kind == "black" {
					checkBlackPixels(path, img)
				} else {
					checkSourceSimilarity(path, resize(artwork, size), img)
				}
			}
		}
	}
}

func checkBlackPixels(path string, img image.Image) {
	bounds := img.Bounds()
	for y := bounds.Min.Y; y < bounds.Max.Y; y += 7 {
		for x := bounds.Min.X; x < bounds.Max.X; x += 7 {
			r, g, b, _ := img.At(x, y).RGBA()
			if r > 4*257 || g > 4*257 || b > 4*257 {
				check(fmt.Errorf("%s contains a non-black pixel at %d,%d", path, x, y))
			}
		}
	}
}

func checkSourceSimilarity(path string, expected, actual image.Image) {
	bounds := actual.Bounds()
	var totalError uint64
	var foregroundSamples uint64
	for y := bounds.Min.Y; y < bounds.Max.Y; y += 16 {
		for x := bounds.Min.X; x < bounds.Max.X; x += 16 {
			er, eg, eb, _ := expected.At(x, y).RGBA()
			if er <= 20*257 && eg <= 20*257 && eb <= 20*257 {
				continue
			}
			ar, ag, ab, _ := actual.At(x, y).RGBA()
			totalError += channelDifference(er, ar) + channelDifference(eg, ag) + channelDifference(eb, ab)
			foregroundSamples++
		}
	}
	if foregroundSamples < 10 {
		check(fmt.Errorf("%s did not sample enough Mio artwork pixels", path))
	}
	meanError := float64(totalError) / float64(foregroundSamples*3)
	if meanError > 8 {
		check(fmt.Errorf("%s differs from Mio artwork (foreground mean channel error %.2f)", path, meanError))
	}
}

func channelDifference(a, b uint32) uint64 {
	ai := int64(a >> 8)
	bi := int64(b >> 8)
	if ai < bi {
		return uint64(bi - ai)
	}
	return uint64(ai - bi)
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
