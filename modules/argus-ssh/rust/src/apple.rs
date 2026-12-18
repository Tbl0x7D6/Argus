use std::ffi::{CStr, CString, c_char};

// Swift withCString owns the input until the call returns. Only the output
// of argus_read crosses the call boundary and must be consumed by argus_free.
#[unsafe(no_mangle)]
unsafe extern "C" fn argus_open(options: *const c_char) -> i32 {
    unsafe { CStr::from_ptr(options) }
        .to_str()
        .map_or(0, crate::open)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn argus_push(id: i32, message: *const c_char) -> bool {
    unsafe { CStr::from_ptr(message) }
        .to_str()
        .is_ok_and(|s| crate::push(id, s))
}

#[unsafe(no_mangle)]
extern "C" fn argus_read(id: i32) -> *mut c_char {
    crate::read(id)
        .and_then(|s| CString::new(s).ok())
        .map_or(std::ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn argus_free(s: *mut c_char) {
    if !s.is_null() {
        drop(unsafe { CString::from_raw(s) });
    }
}

#[unsafe(no_mangle)]
extern "C" fn argus_close(id: i32) {
    crate::close(id);
}
