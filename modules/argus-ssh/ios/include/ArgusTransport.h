#pragma once
#include <stdint.h>
#include <stdbool.h>
int32_t argus_open(const char *options);
bool argus_push(int32_t handle, const char *message);
char * _Nullable argus_read(int32_t handle);
void argus_free(char *data);
void argus_close(int32_t handle);
