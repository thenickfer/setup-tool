GOOS ?= __VAR_BUILD_OS__
GOARCH ?= __VAR_BUILD_ARCH__

TARGET_OS := $(if $(filter host,$(GOOS)),$(shell go env GOHOSTOS),$(GOOS))
TARGET_ARCH := $(if $(filter host,$(GOARCH)),$(shell go env GOHOSTARCH),$(GOARCH))

.PHONY: build

build:
	mkdir -p bin
	GOOS="$(TARGET_OS)" GOARCH="$(TARGET_ARCH)" go build -o "bin/__NAME__-$(TARGET_OS)-$(TARGET_ARCH)$(if $(filter windows,$(TARGET_OS)),.exe)" ./cmd/__NAME__
