package com.remarket.auth.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestIdFilterTest {
    @Test
    void replacesInvalidRequestIdWithUuidV4AndReturnsIt() throws Exception {
        RequestIdFilter filter = new RequestIdFilter();
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader(RequestIdFilter.HEADER, "not-a-uuid");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (req, res) -> {
        });

        UUID requestId = UUID.fromString(response.getHeader(RequestIdFilter.HEADER));
        assertEquals(4, requestId.version());
        assertTrue(response.getHeader(RequestIdFilter.HEADER).length() == 36);
    }
}
